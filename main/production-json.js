// Honeycomb v1 adapter. JSON is data only; exported paths and display strings are ignored.
const MAX_BYTES = 16 * 1024 * 1024;
const fail = () => { throw Error('Invalid honeycomb production v1 data'); };
const number = x => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e7;
const near = (a, b) => Math.abs(a - b) <= 1e-6;
const vector = (p, n) => Array.isArray(p) && p.length === n && p.every(number);
const equal = (a, b) => vector(a, b.length) && a.every((x, i) => near(x, b[i]));

function parse(text) {
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_BYTES) fail();
    let data;
    try { data = JSON.parse(text); } catch (_) { fail(); }
    let nodes = 0;
    function finite(value, depth) {
        if (++nodes > 1000000 || depth > 32) fail();
        if (typeof value === 'number' && !number(value)) fail();
        if (value && typeof value === 'object') Object.values(value).forEach(v => finite(v, depth + 1));
    }
    finite(data, 0);
    if (!data || data.model !== 'honeycomb_shelf' || data.model_version !== 2 ||
        data.production_schema_version !== 1 || data.units !== 'mm' ||
        !Array.isArray(data.parts) || !data.parts.length || data.parts.length > 10000 ||
        !data.counts || data.counts.total_parts !== data.parts.length) fail();
    const counts = data.counts;
    if (!['total_parts','boards','panels','full_cells','half_cells','base'].every(key =>
        Number.isSafeInteger(counts[key]) && counts[key] >= 0 && counts[key] <= 10000) ||
        counts.base > 1 || counts.boards + counts.panels + counts.base !== data.parts.length) fail();
    const ids = new Set();
    return data.parts.map(p => {
        if (!p || typeof p.part_id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(p.part_id) || ids.has(p.part_id)) fail();
        ids.add(p.part_id);
        if (!vector(p.stock_size, 3) || p.stock_size.some(x => x < 0.001 || x > 1e6)) fail();
        const [w, h, t] = p.stock_size;
        if (!number(p.thickness) || !near(p.thickness, t)) fail();
        const outline = [[0,0],[w,0],[w,h],[0,h]];
        if (!Array.isArray(p.outline_local) || p.outline_local.length !== 4 ||
            !p.outline_local.every((v, i) => equal(v, outline[i]))) fail();
        const m = p.local_to_flat;
        if (!Array.isArray(m) || m.length !== 4 || !m.every(row => vector(row, 4))) fail();
        const dx = m[0][3], dy = m[1][3];
        const expected = [[1,0,0,dx],[0,1,0,dy],[0,0,1,0],[0,0,0,1]];
        if (!m.every((row, i) => equal(row, expected[i]))) fail();
        if (!Array.isArray(p.outline_flat) || p.outline_flat.length !== 4 ||
            !p.outline_flat.every((v, i) => equal(v, [outline[i][0]+dx, outline[i][1]+dy]))) fail();
        if (!Array.isArray(p.operations) || p.operations.length !== 2) fail();
        const ends = new Set(), lines = [];
        p.operations.forEach(op => {
            if (!op || !['miter','straight'].includes(op.kind) || !['start','end'].includes(op.end) || ends.has(op.end)) fail();
            ends.add(op.end);
            const miter = op.kind === 'miter';
            if (op.layer !== (miter ? 'MITER_CUT' : 'OUTER_CUT') || op.order !== (miter ? 1 : 2) ||
                op.material_side !== (op.end === 'start' ? '+u' : '-u') ||
                op.bevel_angle_from_vertical_deg !== (miter ? 30 : 0) ||
                op.tool_included_angle_deg !== (miter ? 60 : null) ||
                op.tip_depth_from_top !== (miter ? t : null) ||
                !number(op.offset) || !near(op.offset, miter ? t / Math.sqrt(3) : 0) ||
                !op.orientation || op.orientation.face_down !== 'outer_long' || op.orientation.face_up !== 'inner_short') fail();
            if (!miter) { if (op.axis_local !== null || op.axis_flat !== null) fail(); return; }
            const x = op.end === 'start' ? 0 : w;
            const axis = [[x,0,0],[x,h,0]];
            if (!Array.isArray(op.axis_local) || op.axis_local.length !== 2 ||
                !op.axis_local.every((v, i) => equal(v, axis[i])) ||
                !Array.isArray(op.axis_flat) || op.axis_flat.length !== 2 ||
                !op.axis_flat.every((v, i) => equal(v, [axis[i][0]+dx,axis[i][1]+dy,0]))) fail();
            // Internal contract: per-source-part open line operations in parser units, with layer.
            lines.push({layer:'MITER_CUT', replacesEdge:op.end, points:op.axis_local.map(v => ({x:v[0], y:-v[1]}))});
        });
        if (p.operations.reduce((sum, op) => sum + op.offset, 0) >= w) fail();
        return {partId:p.part_id, width:w, height:h, lines};
    });
}

let serial = 0;
function importProduction(deepnest, text, filename, scale) {
    const records = parse(text), factor = Number(scale) / 25.4;
    if (!Number.isFinite(factor) || factor <= 0) fail();
    const oldParts = deepnest.parts.length, oldImports = deepnest.imports.length;
    const batch = ++serial;
    try {
        records.forEach(record => {
            // Parse one closed outline at a time: no containment/grouping or geometry matching.
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${record.width}mm" height="${record.height}mm" viewBox="0 0 ${record.width} ${record.height}"><path d="M0 0 L${record.width} 0 L${record.width} ${-record.height} L0 ${-record.height} Z"/></svg>`;
            const imported = deepnest.importsvg(null, null, svg);
            if (imported.length !== 1 || imported[0].svgelements.length !== 1) throw Error('Production outline could not be parsed');
            const part = imported[0];
            if (!near(part.bounds.x, 0) || !near(part.bounds.y, -record.height*factor) ||
                !near(part.bounds.width, record.width*factor) || !near(part.bounds.height, record.height*factor)) throw Error('Production parser scale mismatch');
            part.filename = filename;
            part.quantity = 1;
            part.productionId = `${batch}:${record.partId}`;
            part.partId = record.partId;
            const freezePoints = points => Object.freeze(points.map(p => Object.freeze({x:p.x*factor,y:p.y*factor})));
            part.machining = Object.freeze({version:1,
                cutOutline:freezePoints([{x:0,y:0},{x:record.width,y:0},{x:record.width,y:-record.height},{x:0,y:-record.height}]),
                lines:Object.freeze(record.lines.map(line => Object.freeze({layer:line.layer, replacesEdge:line.replacesEdge,
                    points:freezePoints(line.points)})))});
        });
        const parts = deepnest.parts.slice(oldParts);
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        // Preview rows only; source outlines and machining coordinates stay local.
        let y = 0;
        parts.forEach(part => {
            const group = document.createElementNS(svg.namespaceURI, 'g');
            group.setAttribute('transform', `translate(0 ${y-part.bounds.y})`);
            part.svgelements.forEach(e => group.appendChild(e.cloneNode(true)));
            svg.appendChild(group); y += part.bounds.height;
        });
        svg.setAttribute('width', String(Math.max(...parts.map(p => p.bounds.width))));
        svg.setAttribute('height', String(y));
        deepnest.imports.push({filename, svg});
        return parts;
    } catch (error) {
        deepnest.parts.splice(oldParts); deepnest.imports.splice(oldImports);
        throw error;
    }
}

const identities = new WeakMap();
let identity = 0;
function state(parts, scale) {
    return JSON.stringify([Number(scale), parts.map(p => {
        if (!identities.has(p)) identities.set(p, ++identity);
        return [identities.get(p), p.quantity, !!p.sheet, p.productionId];
    })]);
}
const hasProduction = parts => parts.some(p => p.machining);
function validateNest(nest, parts, scale) {
    if (!hasProduction(parts) && !nest.machiningState) return;
    if (nest.machiningState !== state(parts, scale)) throw Error('Parts, quantities or scale changed. Run nesting again before CNC export.');
    const counts = new Map(), placedIds = new Set();
    nest.placements.forEach(sheet => {
        if (!parts[sheet.sheet]?.sheet || parts[sheet.sheet].machining) throw Error('Invalid production sheet');
        sheet.sheetplacements.forEach(p => {
            if (!parts[p.source] || parts[p.source].sheet || ![p.x,p.y,p.rotation].every(Number.isFinite) || placedIds.has(p.id)) throw Error('Invalid or duplicate production placement');
            placedIds.add(p.id);
            counts.set(p.source, (counts.get(p.source) || 0) + 1);
        });
    });
    parts.forEach((p, i) => {
        if (!p.sheet && (!Number.isSafeInteger(p.quantity) || p.quantity < 0 || (counts.get(i) || 0) !== p.quantity)) throw Error('Incomplete nesting: place every requested part before CNC export.');
    });
}
module.exports = {parse, importProduction, state, hasProduction, validateNest, MAX_BYTES};
