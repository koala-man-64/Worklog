// This module also runs verbatim in offline exports and the CLI's isolated browser.
const ns = "http://www.w3.org/2000/svg";
// Worklog's light and dark colours, copied from src/styles/base.css so that an export draws as the
// app does with no style sheet beside it. src/diagramTheme.test.ts keeps the two the same.
export const themes = {
  light: {
    paper: "#fffefa",
    paper2: "#f2f1ea",
    bg: "#f7f6f1",
    ink: "#282e2b",
    muted: "#62685f",
    line: "#dedfd6",
    edge: "#80867c",
    teal: "#27675d",
    wash: "#e8eee8",
    danger: "#a83b2e",
    amber: "#a1430a",
    doing: "#d97706",
    waiting: "#4a72b0",
    waitingInk: "#1e3f73",
    active: "#7c3aed",
    activeInk: "#4c1d95",
    parked: "#9aa29c",
    done: "#27675d",
  },
  dark: {
    paper: "#252a27",
    paper2: "#2c322e",
    bg: "#1d221f",
    ink: "#e6e9df",
    muted: "#a2afa4",
    line: "#424b43",
    edge: "#7d887f",
    teal: "#9bcbb8",
    wash: "#2f4339",
    danger: "#ffad9d",
    amber: "#f5b75a",
    doing: "#f59e0b",
    waiting: "#7ea4e0",
    waitingInk: "#bcd2f7",
    active: "#a78bfa",
    activeInk: "#ddd6fe",
    parked: "#68736c",
    done: "#52a38c",
  },
};
// The theme chosen in Worklog's Settings, or the system's where none is: an export has only the latter.
function scheme() {
  const chosen = document.documentElement.dataset.theme;
  return chosen === "dark" ||
    (chosen !== "light" && matchMedia("(prefers-color-scheme: dark)").matches)
    ? "dark"
    : "light";
}
const kinds = ["flow", "database", "queue", "proposed", "source-only", "trace"];
// A connection's line, and its label in a colour that stays readable as small text.
const strokes = (t) => ({
  flow: t.edge,
  database: t.waiting,
  queue: t.done,
  proposed: t.doing,
  "source-only": t.active,
  trace: t.muted,
});
const inks = (t) => ({
  flow: t.muted,
  database: t.waitingInk,
  queue: t.teal,
  proposed: t.amber,
  "source-only": t.activeInk,
  trace: t.muted,
});
const body = '"Segoe UI", Tahoma, sans-serif',
  display = 'Georgia, "Times New Roman", serif';
function element(parent, tag, attrs = {}, label) {
  const el = document.createElementNS(ns, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (label != null) el.textContent = label;
  parent?.append(el);
  return el;
}
function bounds(items) {
  if (!items.length) return { x: 0, y: 0, w: 1200, h: 700 };
  const x = Math.min(...items.map((p) => p.x)) - 32,
    y = Math.min(...items.map((p) => p.y)) - 32;
  return {
    x,
    y,
    w: Math.max(...items.map((p) => p.x + p.w)) - x + 32,
    h: Math.max(...items.map((p) => p.y + p.h)) - y + 32,
  };
}
function intersects(a, b, gap = 0) {
  return (
    a.x < b.x + b.w + gap &&
    b.x < a.x + a.w + gap &&
    a.y < b.y + b.h + gap &&
    b.y < a.y + a.h + gap
  );
}
function port(p, side) {
  return [
    p.x + (side === "left" ? 0 : side === "right" ? p.w : p.w / 2),
    p.y + (side === "top" ? 0 : side === "bottom" ? p.h : p.h / 2),
  ];
}
function points(e, places) {
  const a = port(places.get(e.start), e.outPort),
    b = port(places.get(e.end), e.inPort);
  if (e.via.length) return [a, ...e.via, b];
  const horizontal = (side) => ["left", "right"].includes(side);
  if (horizontal(e.outPort) !== horizontal(e.inPort))
    return [a, horizontal(e.outPort) ? [b[0], a[1]] : [a[0], b[1]], b];
  const axis = horizontal(e.outPort) ? 0 : 1,
    mid = (a[axis] + b[axis]) / 2;
  return [
    a,
    a.map((v, i) => (i === axis ? mid : v)),
    b.map((v, i) => (i === axis ? mid : v)),
    b,
  ];
}
function rect(parent, p, fill, stroke = "none", rx = 12) {
  return element(parent, "rect", {
    x: p.x,
    y: p.y,
    width: p.w,
    height: p.h,
    fill,
    stroke,
    rx,
    "stroke-width": 2,
  });
}
let measure;
function lines(s, width, size, bold = false, serif = false) {
  measure.font = (bold ? "600 " : "") + size + "px " + (serif ? display : body);
  const out = [];
  for (const part of s.split("\n")) {
    let line = "";
    for (const word of part.split(/\s+/)) {
      const joined = line ? line + " " + word : word;
      if (measure.measureText(joined).width <= width) {
        line = joined;
        continue;
      }
      if (line) out.push(line);
      line = "";
      for (const ch of word) {
        if (line && measure.measureText(line + ch).width > width) {
          out.push(line);
          line = "";
        }
        line += ch;
      }
    }
    out.push(line);
  }
  return out;
}
function text(g, x, y, s, size, color, bold = false, serif = false) {
  return element(
    g,
    "text",
    {
      x,
      y,
      "font-size": size,
      fill: color,
      "font-weight": bold ? 600 : 400,
      ...(serif ? { "font-family": display } : {}),
    },
    s,
  );
}
function picture(doc, options = {}) {
  measure ??= document.createElement("canvas").getContext("2d");
  const {
    selected,
    trace,
    match,
    hidden = new Set(),
    simple = false,
    edit = false,
  } = options;
  const t = themes[scheme()],
    { ink, muted, bg } = t,
    accent = t.teal,
    stroke = strokes(t),
    labelInk = inks(t);
  const issues = [],
    labels = [],
    items = [...doc.sections, ...doc.placements, ...doc.annotations];
  const box = options.box || bounds(items);
  const svg = element(null, "svg", {
    xmlns: ns,
    "font-family": body,
    viewBox: [box.x, box.y, box.w, box.h].join(" "),
    width: box.w,
    height: box.h,
  });
  const defs = element(svg, "defs");
  for (const [kind, color] of Object.entries(stroke)) {
    const marker = element(defs, "marker", {
      id: "arr-" + kind,
      markerWidth: 8,
      markerHeight: 8,
      refX: 7,
      refY: 4,
      orient: "auto",
    });
    element(marker, "path", { d: "M0 0L8 4L0 8Z", fill: color });
  }
  rect(svg, { x: -200000, y: -200000, w: 400000, h: 400000 }, bg, "none", 0);
  const components = new Map(doc.components.map((c) => [c.id, c])),
    places = new Map(doc.placements.map((p) => [p.id, p]));
  const group = (type, p) =>
    element(svg, "g", {
      "data-group": type,
      "data-key": p.id,
      cursor: "pointer",
    });
  const report = (kind, id, other, area) => {
    if (!options.box || intersects(area, box))
      issues.push({ kind, id, other, x: area.x, y: area.y });
  };
  function block(g, p, s, top, size, color, bold, limit, serif = false) {
    let y = top;
    if (!s) return y;
    for (const line of lines(s, p.w - 40, size, bold, serif)) {
      y += size + 5;
      if (y > limit) {
        report("clipped text", p.id, line.slice(0, 50), p);
        break;
      }
      text(g, p.x + 20, p.y + y, line, size, color, bold, serif);
    }
    return y;
  }
  for (const p of doc.sections) {
    if (hidden.has(p.id)) continue;
    const g = group("sections", p);
    rect(g, p, t.paper2, t.line, 14);
    // A section is headed as a Worklog page is: in the display face, at regular weight.
    block(g, p, p.title, 14, 26, ink, false, p.h - 8, true);
    if (!simple) block(g, p, p.description, 54, 15, muted, false, p.h - 8);
  }
  const visible = (p) =>
    !hidden.has(p.section) &&
    !(
      hidden.has(":proposed") &&
      components.get(p.component).status === "Proposed"
    );
  for (const e of doc.edges) {
    const a = places.get(e.start),
      b = places.get(e.end);
    if (!a || !b || !visible(a) || !visible(b) || hidden.has(":" + e.kind))
      continue;
    const active = trace && (trace === a.component || trace === b.component);
    if (e.kind === "trace" && !active && !edit) continue;
    const g = group("edges", e),
      pts = points(e, places);
    const color = active ? accent : stroke[e.kind];
    if (trace && !active) g.setAttribute("opacity", ".18");
    const path = pts.map((pair) => pair.join(",")).join(" ");
    element(g, "polyline", {
      points: path,
      fill: "none",
      stroke: "transparent",
      "stroke-width": 16,
    });
    element(g, "polyline", {
      points: path,
      fill: "none",
      stroke: color,
      "stroke-width": active ? 4 : 2.5,
      "marker-end": "url(#arr-" + e.kind + ")",
      "stroke-dasharray":
        e.kind === "queue"
          ? "3 6"
          : ["source-only", "database", "trace"].includes(e.kind)
            ? "10 6"
            : "none",
    });
    let longest = 0,
      mid;
    for (let i = 1; i < pts.length; i++) {
      const [x, y] = pts[i - 1],
        [u, v] = pts[i];
      const r = {
        x: Math.min(x, u),
        y: Math.min(y, v),
        w: Math.abs(x - u),
        h: Math.abs(y - v),
      };
      if (r.w + r.h > longest) {
        longest = r.w + r.h;
        mid = [(x + u) / 2, (y + v) / 2];
      }
      if (e.kind !== "trace")
        for (const p of doc.placements) {
          if (p === a || p === b || !intersects(p, r)) continue;
          if (
            !r.w ||
            !r.h ||
            Math.max(
              0,
              Math.min((p.x - x) / (u - x), (p.x + p.w - x) / (u - x)),
              Math.min((p.y - y) / (v - y), (p.y + p.h - y) / (v - y)),
            ) <
              Math.min(
                1,
                Math.max((p.x - x) / (u - x), (p.x + p.w - x) / (u - x)),
                Math.max((p.y - y) / (v - y), (p.y + p.h - y) / (v - y)),
              )
          )
            report("crosses card", e.id, p.id, r);
        }
    }
    if (!longest) report("ambiguous path", e.id, "", a);
    if (e.label && mid && !simple) {
      measure.font = "14px " + body;
      const w = measure.measureText(e.label).width + 16;
      const r = { id: e.id, x: mid[0] - w / 2, y: mid[1] - 14, w, h: 26 };
      for (const p of [...labels, ...doc.placements])
        if (intersects(p, r)) report("label overlap", e.id, p.id, r);
      labels.push(r);
      rect(g, r, bg);
      text(
        g,
        r.x + 8,
        r.y + 18,
        e.label,
        14,
        active ? accent : labelInk[e.kind],
      );
    }
  }
  const cards = [...doc.placements, ...doc.annotations];
  for (const [index, p] of cards.entries()) {
    const c = components.get(p.component);
    if (c && !visible(p)) continue;
    const g = group(c ? "placements" : "annotations", p);
    for (const other of cards.slice(0, index))
      if (intersects(p, other, 10))
        report(intersects(p, other) ? "overlap" : "crowded", p.id, other.id, p);
    const section = doc.sections.find((s) => s.id === p.section);
    if (
      section &&
      (p.x < section.x ||
        p.y < section.y + 52 ||
        p.x + p.w > section.x + section.w ||
        p.y + p.h > section.y + section.h)
    )
      report("outside section", p.id, p.section, p);
    const state = c?.status || "";
    // The card's edge takes its state's colour, and the state's line of text the readable one.
    const [color, tone] =
      state === "Proposed"
        ? [t.doing, t.amber]
        : state === "Built only"
          ? [t.active, t.activeInk]
          : /Stopped|Paused|Missing/.test(state)
            ? [t.parked, muted]
            : c?.kind === "Storage"
              ? [t.waiting, t.waitingInk]
              : [t.done, t.teal];
    const direction = options.related?.get(p.component);
    if (
      c &&
      ((trace && p.component !== trace && !direction) ||
        (match && !match.has(c.id)))
    )
      g.setAttribute("opacity", ".2");
    const border =
      p.component && trace === p.component
        ? ink
        : direction === "up"
          ? t.waiting
          : direction === "down"
            ? t.done
            : t.line;
    rect(g, p, c ? t.paper : t.wash, border, 7);
    if (c) {
      element(g, "path", {
        d: "M" + (p.x + 1) + " " + (p.y + 16) + "v" + (p.h - 32),
        stroke: color,
        "stroke-width": 4,
      });
      const meta = [c.repo || c.kind, c.trigger, c.cron, state]
        .filter(Boolean)
        .join("   /   ");
      let y = block(g, p, c.title, 10, simple ? 32 : 19, ink, true, p.h - 12);
      if (simple && p.h - y > 52) {
        y = block(
          g,
          p,
          [c.status, c.trigger === "Component" ? "" : c.trigger]
            .filter(Boolean)
            .join("  /  ") || c.kind,
          y + 6,
          23,
          tone,
          true,
          p.h - 10,
        );
        if (!options.tiny && p.h - y > 44) {
          const rows = lines(c.description, p.w - 40, 21);
          const count = Math.floor((p.h - y - 14) / 26);
          rows
            .slice(0, count)
            .forEach((line, i) =>
              text(
                g,
                p.x + 20,
                p.y + y + 30 + i * 26,
                i === count - 1 && rows.length > count
                  ? line.slice(0, -2) + "…"
                  : line,
                21,
                muted,
              ),
            );
        }
      }
      if (!simple) {
        y = block(g, p, meta, y + 3, 13, tone, true, p.h - 10);
        y = block(g, p, c.description, y + 6, 15, muted, false, p.h - 10);
        y = block(
          g,
          p,
          [c.source, c.output].filter(Boolean).join(" → "),
          y + 4,
          14,
          ink,
          false,
          p.h - 10,
        );
        block(
          g,
          p,
          c.event,
          y + 2,
          13,
          c.event.includes("Retry") ? t.danger : muted,
          false,
          p.h - 10,
        );
      }
    } else {
      const y = block(
        g,
        p,
        p.title,
        8,
        simple ? 23 : 18,
        t.teal,
        true,
        p.h - 10,
      );
      if (!simple || !options.tiny)
        block(
          g,
          p,
          p.description,
          y + 3,
          simple ? 17 : 15,
          muted,
          false,
          p.h - 10,
        );
    }
  }
  if (edit && selected) {
    const [type, key] = selected,
      p = doc[type].find((v) => v.id === key);
    if (p?.w) {
      rect(svg, p, "none", t.doing, 7).setAttribute("pointer-events", "none");
      element(svg, "rect", {
        x: p.x + p.w - 9,
        y: p.y + p.h - 9,
        width: 18,
        height: 18,
        fill: t.doing,
        cursor: "nwse-resize",
        "data-resize": "yes",
      });
    } else if (type === "edges" && p) {
      for (const [i, [x, y]] of p.via.entries())
        element(svg, "circle", {
          cx: x,
          cy: y,
          r: 8,
          fill: t.doing,
          "data-point": i,
        });
    }
  }
  return { svg, issues, box };
}

function html(parent, tag, content, props = {}) {
  const el = document.createElement(tag);
  if (content != null) el.textContent = content;
  Object.assign(el, props);
  parent.append(el);
  return el;
}
function button(parent, label, action, cls = "") {
  return html(parent, "button", label, {
    onclick: action,
    className: cls,
    type: "button",
  });
}
function select(parent, title, values, fn, current = "") {
  const list = html(parent, "select", null, { title, ariaLabel: title });
  html(list, "option", title, { value: "" });
  for (const [value, label] of values) html(list, "option", label, { value });
  list.value = current;
  list.onchange = () => fn(list.value);
  return list;
}
function serialize(svg) {
  return new XMLSerializer().serializeToString(svg);
}
function size(box) {
  const scale = Math.min(
    1,
    8000 / Math.max(box.w, box.h),
    Math.sqrt(45000000 / box.w / box.h),
  );
  return [Math.ceil(box.w * scale), Math.ceil(box.h * scale)];
}
function download(blob, fmt) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "diagram." + fmt;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function exportFile(doc, fmt, source) {
  const data = JSON.stringify(doc, null, 2);
  if (fmt === "json") return download(new Blob([data]), fmt);
  if (fmt === "html")
    return download(
      new Blob([
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0}</style><main></main><script type="module">',
        source,
        "\nstandalone({format:'html',doc:JSON.parse(" +
          JSON.stringify(data).replaceAll("<", "\\u003c") +
          ")})",
        "</scr" + "ipt>",
      ]),
      fmt,
    );
  const { svg, box } = picture(doc);
  const xml = serialize(svg);
  if (fmt === "svg")
    return download(new Blob([xml], { type: "image/svg+xml" }), fmt);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = size(box);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((b) => download(b, fmt));
  };
  // Worklog's img-src policy allows data URLs for images but blocks blob URLs.
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
}
export function thumbnail(host, doc) {
  const { svg } = picture(doc);
  svg.style.cssText = "width:100%;height:100%";
  host.replaceChildren(svg);
}
// What the editor calls each field and each kind of object.
const words = {
  title: "Title",
  kind: "Kind",
  description: "Description",
  section: "Section",
  x: "X",
  y: "Y",
  w: "Width",
  h: "Height",
  source: "From",
  output: "To",
  repo: "Repository",
  status: "Status",
  trigger: "Trigger",
  workload: "Workload",
  cron: "Schedule",
  event: "Event",
  url: "Source link",
  manifest: "Manifest link",
  label: "Label",
  start: "Starts at",
  end: "Ends at",
  outPort: "Leaves from",
  inPort: "Arrives at",
  via: "Waypoints · [[x,y], …]",
};
const names = {
  placements: "Card",
  sections: "Section",
  annotations: "Note",
  views: "View",
  edges: "Connection",
};
export function mount(host, initial, config = {}) {
  const root = host.shadowRoot || host.attachShadow({ mode: "open" });
  root.replaceChildren();
  html(
    root,
    "style",
    // Worklog's controls, as base.css draws them: the colours come from the theme set on .wrap.
    [
      "*{box-sizing:border-box}",
      ":host{display:block;min-height:430px;height:100%}",
      ".wrap{height:100%;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--line);border-radius:7px;background:var(--bg);color:var(--ink);font:14px/1.5 " +
        body +
        "}",
      ".bar{display:flex;gap:6px;align-items:center;padding:8px 10px;flex-wrap:wrap;border-bottom:1px solid var(--line);background:var(--paper)}",
      ".main{display:flex;flex:1;min-height:0;position:relative}",
      "aside{width:280px;padding:14px;overflow:auto;flex-shrink:0;background:var(--paper);border-right:1px solid var(--line);scrollbar-color:var(--edge) var(--paper)}",
      "button,input,textarea,select{font:inherit;color:var(--ink);border-radius:5px;max-width:100%}",
      "button{padding:4px 11px;min-height:30px;background:var(--paper);border:1px solid var(--line);cursor:pointer}",
      "input,textarea,select{padding:5px 9px;background:var(--paper);border:1px solid var(--edge)}",
      "select{cursor:pointer}",
      "button:hover{border-color:var(--teal);background:var(--wash)}",
      "button.primary{background:var(--teal);border-color:var(--teal);color:var(--bg)}",
      "button:disabled{opacity:.45;cursor:not-allowed}",
      ":focus-visible{outline:2px solid var(--teal);outline-offset:1px}",
      "aside button,aside select,aside input:not([type=checkbox]),textarea{width:100%;margin:3px 0;text-align:left}",
      "input[type=checkbox]{accent-color:var(--teal);width:15px;height:15px;margin:0 6px;vertical-align:middle}",
      "textarea{min-height:74px;resize:vertical}",
      "label,small,summary{display:block;margin:8px 0 3px;color:var(--muted);font-size:12px}",
      "summary{cursor:pointer}",
      "h3{font:400 22px/1.2 " +
        display +
        ";letter-spacing:-.03em;margin:4px 0 10px;overflow-wrap:anywhere}",
      "p{margin:0 0 10px;overflow-wrap:anywhere}",
      ".link{display:flex;align-items:center;gap:8px}",
      ".link a{flex:1;min-width:0;margin:4px 0}",
      "aside .link button{width:auto;flex-shrink:0}",
      "a{display:block;color:var(--teal);text-underline-offset:3px;margin:7px 0;overflow-wrap:anywhere}",
      ".stage{flex:1;min-width:0;touch-action:none;overflow:hidden;cursor:grab;outline:none;position:relative}",
      ".stage:focus-visible{box-shadow:inset 0 0 0 2px var(--teal)}",
      ".stage>svg:not(.mini){display:block;width:100%;height:100%;user-select:none}",
      ".stage>button{position:absolute;font-size:15px;line-height:1.3;font-weight:600;border-color:var(--teal);box-shadow:0 4px 18px #0003}",
      ".mini{position:absolute;right:14px;bottom:14px;width:144px;height:92px;background:var(--paper);border:1px solid var(--edge);border-radius:5px;cursor:crosshair}",
      ".note{padding:5px 12px;color:var(--muted);font-size:12px;background:var(--paper);border-top:1px solid var(--line)}",
      ".note.error{color:var(--danger)}",
      "@media(max-width:700px){aside{position:absolute;inset:0 auto 0 0;z-index:2;width:min(88%,290px)}.mini{width:90px;height:60px}.bar{padding:5px;gap:4px}.bar button{padding:4px 6px}}",
    ].join(""),
  );
  const wrap = html(root, "div", null, { className: "wrap" }),
    bar = html(wrap, "div", null, { className: "bar" }),
    tools = html(wrap, "div", null, { className: "bar" }),
    main = html(wrap, "div", null, { className: "main" }),
    side = html(main, "aside"),
    stage = html(main, "div", null, { className: "stage", tabIndex: 0 }),
    status = html(wrap, "div", null, { className: "note" });
  let t;
  function skin() {
    const name = scheme();
    t = themes[name];
    wrap.style.colorScheme = name;
    for (const [k, v] of Object.entries(t)) wrap.style.setProperty("--" + k, v);
  }
  skin();
  let doc = structuredClone(initial),
    edit = false,
    sel = null,
    trace = "",
    hidden = new Set(),
    filter = {},
    zoom = 1,
    x = 0,
    y = 0,
    issues = [],
    pointer = null,
    connect = "",
    multi = new Set(),
    dirty = !!config.draft,
    saving = false;
  const undo = [],
    redo = [];
  const note = (msg, error = false) => {
    status.textContent = msg;
    status.className = "note" + (error ? " error" : "");
  };
  const find = (type, key) => doc[type].find((i) => i.id === key);
  const selected = () => sel && find(...sel);
  const all = () =>
    bounds([...doc.placements, ...doc.sections, ...doc.annotations]);
  const component = (p) => find("components", p.component);
  const snap = (n) => Math.round(n / 10) * 10;
  const key = () => crypto.randomUUID();
  function match(c) {
    return Object.entries(filter).every(
      ([k, v]) =>
        !v ||
        (k === "q"
          ? Object.values(c).join(" ").toLowerCase().includes(v.toLowerCase())
          : c[k] === v),
    );
  }
  let activeView = null;
  function fit(b = all(), cap = 2) {
    activeView = doc.views.includes(b) ? b : null;
    zoom = Math.max(
      0.001,
      Math.min(
        cap,
        (stage.clientWidth - 26) / b.w,
        (stage.clientHeight - 26) / b.h,
      ),
    );
    x = b.x + b.w / 2;
    y = b.y + b.h / 2;
    draw();
  }
  function links() {
    const result = new Map();
    for (const e of doc.edges) {
      const a = find("placements", e.start)?.component,
        b = find("placements", e.end)?.component;
      if (a === trace) result.set(b, "down");
      if (b === trace) result.set(a, "up");
    }
    return result;
  }
  // A redraw the person did not ask for, as when the page around the canvas changes size, leaves
  // the line under it alone: it may be saying what a save just did.
  function draw(quiet = false) {
    const viewport = {
      x: x - stage.clientWidth / zoom / 2,
      y: y - stage.clientHeight / zoom / 2,
      w: stage.clientWidth / zoom,
      h: stage.clientHeight / zoom,
    };
    const result = picture(doc, {
      edit,
      selected: sel,
      trace,
      related: links(),
      tiny: zoom < 0.25,
      simple: zoom < 0.68 && !edit,
      hidden,
      match: new Set(doc.components.filter(match).map((c) => c.id)),
    });
    const svg = result.svg;
    issues = result.issues;
    svg.setAttribute("viewBox", Object.values(viewport).join(" "));
    for (const p of doc.placements)
      if (multi.has(p.id))
        rect(svg, p, "none", t.teal, 7).setAttribute("pointer-events", "none");
    if (pointer?.move) {
      const p = selected();
      if (p?.w)
        for (const axis of ["x", "y"])
          if (doc.placements.some((q) => q !== p && q[axis] === p[axis]))
            element(
              svg,
              "line",
              axis === "x"
                ? { x1: p.x, x2: p.x, y1: -100000, y2: 100000, stroke: t.teal }
                : { y1: p.y, y2: p.y, x1: -100000, x2: 100000, stroke: t.teal },
            );
    }
    const b = all();
    const mini = element(null, "svg", {
      class: "mini",
      viewBox: Object.values(b).join(" "),
      preserveAspectRatio: "none",
    });
    for (const p of doc.placements)
      rect(mini, p, p.component === trace ? t.teal : t.edge);
    rect(mini, viewport, t.teal + "28", t.teal, 0).setAttribute(
      "stroke-width",
      b.w / 110,
    );
    mini.onpointerdown = (ev) => {
      activeView = null;
      ev.stopPropagation();
      const r = mini.getBoundingClientRect();
      x = b.x + ((ev.clientX - r.left) / r.width) * b.w;
      y = b.y + ((ev.clientY - r.top) / r.height) * b.h;
      draw();
    };
    if (activeView && !edit && !trace) {
      const v = activeView;
      const x1 = (v.x - viewport.x) * zoom,
        y1 = (v.y - viewport.y) * zoom;
      svg.style.clipPath =
        "inset(" +
        [
          y1,
          stage.clientWidth - x1 - v.w * zoom,
          stage.clientHeight - y1 - v.h * zoom,
          x1,
        ]
          .map((n) => Math.max(0, n - 3) + "px")
          .join(" ") +
        ")";
    }
    stage.replaceChildren(svg);
    if (
      !edit &&
      !trace &&
      !activeView &&
      zoom < 0.25 &&
      !hidden.size &&
      !Object.values(filter).some(Boolean)
    ) {
      for (const v of doc.views) {
        const w = Math.min(v.w * zoom - 10, 246),
          h = Math.min(v.h * zoom - 10, 94);
        if (w < 115 || h < 40) continue;
        const left = (v.x + v.w / 2 - viewport.x) * zoom - w / 2,
          top = (v.y + v.h / 2 - viewport.y) * zoom - h / 2;
        if (
          left < 0 ||
          top < 0 ||
          left + w > stage.clientWidth ||
          top + h > stage.clientHeight
        )
          continue;
        const tile = button(stage, v.title, () => openView(v));
        tile.setAttribute("aria-label", "Open " + v.title);
        tile.onpointerdown = (e) => e.stopPropagation();
        tile.style.cssText =
          "left:" +
          left +
          "px;top:" +
          top +
          "px;width:" +
          w +
          "px;height:" +
          h +
          "px";
      }
    }
    if (b.w > viewport.w || b.h > viewport.h) {
      mini.style.opacity = ".82";
      if (side.hidden) stage.append(mini);
      else {
        mini.style.cssText =
          "position:static;width:100%;height:92px;margin-top:10px";
        side.querySelector(".mini")?.remove();
        side.append(mini);
      }
    } else side.querySelector(".mini")?.remove();
    pct.textContent = Math.round(zoom * 100) + "%";
    if (!saving && !quiet)
      note(
        connect
          ? "Select a destination card"
          : (dirty ? "Unsaved edits   ·   " : "") +
              doc.components.length +
              " components   ·   " +
              doc.edges.length +
              " connections   ·   " +
              (edit
                ? issues.length + " layout findings"
                : "Scroll to zoom   ·   Drag to pan   ·   Esc clears selection"),
      );
  }
  function checkpoint(old = structuredClone(doc)) {
    undo.push(old);
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    dirty = true;
  }
  function refresh() {
    draw();
    panel();
    toolbar();
  }
  function change(fn) {
    checkpoint();
    fn();
    refresh();
  }
  function reset() {
    trace = "";
    sel = null;
    connect = "";
    multi.clear();
    filter = {};
    hidden.clear();
    refresh();
  }
  function history(from, to) {
    if (!from.length) return;
    to.push(doc);
    doc = from.pop();
    dirty = true;
    reset();
  }
  function focus(id) {
    const p = doc.placements.find((p) => p.component === id);
    if (!p) return;
    hidden.delete(p.section);
    hidden.delete(":proposed");
    trace = id;
    sel = ["placements", p.id];
    filter = {};
    side.hidden = false;
    fit(
      { ...p, x: p.x - p.w * 0.6, w: p.w * 2.2, y: p.y - p.h, h: p.h * 3 },
      1.3,
    );
    panel();
  }
  function add(type) {
    const id = key(),
      p = { id, x: snap(x - 210), y: snap(y - 100), w: 420, h: 200 };
    change(() => {
      if (type === "placements") {
        doc.components.push({
          id,
          title: "New service",
          kind: "Service",
          description: "",
          source: "",
          output: "",
          refs: [],
          repo: "",
          status: "",
          trigger: "",
          event: "",
          cron: "",
          workload: false,
          url: null,
          manifest: null,
        });
        doc.placements.push({ ...p, component: id, section: null });
      } else if (type === "views") {
        doc.views.push({
          id,
          title: "New view",
          hidden: [...hidden],
          description: "",
          x: Math.round(x - stage.clientWidth / zoom / 2),
          y: Math.round(y - stage.clientHeight / zoom / 2),
          w: Math.round(stage.clientWidth / zoom),
          h: Math.round(stage.clientHeight / zoom),
        });
      } else
        doc[type].push({
          ...p,
          title: type === "sections" ? "New section" : "Note",
          description: "",
          ...(type === "sections" ? { w: 940, h: 540 } : {}),
        });
      sel = [type, id];
      side.hidden = false;
    });
  }
  function remove() {
    const p = selected();
    if (!p) return;
    change(() => {
      const [type, id] = sel;
      doc[type] = doc[type].filter((item) => item.id !== id);
      if (type === "placements") {
        doc.edges = doc.edges.filter((e) => e.start !== id && e.end !== id);
        if (!doc.placements.some((q) => q.component === p.component))
          doc.components = doc.components.filter((c) => c.id !== p.component);
      }
      if (type === "sections")
        for (const q of doc.placements) if (q.section === id) q.section = null;
      sel = null;
      multi.clear();
    });
  }
  function align(mode) {
    const rows = doc.placements.filter((p) => multi.has(p.id));
    if (rows.length < 2) return note("Shift-click at least two cards first");
    const axis = mode === "left" || mode === "across" ? "x" : "y";
    rows.sort((a, b) => a[axis] - b[axis]);
    const start = rows[0][axis],
      delta = ["top", "left"].includes(mode)
        ? 0
        : (rows.at(-1)[axis] - start) / (rows.length - 1);
    change(() =>
      rows.forEach((p, i) => (p[axis] = Math.round(start + i * delta))),
    );
  }
  function toolbar() {
    tools.style.display = edit ? "flex" : "none";
    tools.replaceChildren();
    if (!edit) return;
    for (const [type, title] of [
      ["placements", "Card"],
      ["sections", "Section"],
      ["annotations", "Note"],
      ["views", "View"],
    ])
      button(tools, "+ " + title, () => add(type));
    button(tools, "Undo", () => history(undo, redo)).disabled = !undo.length;
    button(tools, "Redo", () => history(redo, undo)).disabled = !redo.length;
    select(
      tools,
      "Align / distribute",
      [
        ["left", "Align left"],
        ["top", "Align top"],
        ["across", "Distribute across"],
        ["down", "Distribute down"],
      ],
      align,
    );
    button(tools, "Map settings", () => {
      sel = null;
      side.hidden = false;
      panel();
    });
    button(tools, "Check layout", () => {
      side.hidden = false;
      side.replaceChildren();
      html(side, "h3", issues.length + " findings");
      for (const i of issues)
        button(side, i.kind + " · " + i.id + " / " + i.other, () =>
          fit({ ...i, w: 500, h: 320 }),
        );
    });
  }
  const refName = (ref) =>
    // Worklog names the record; an export knows only its address.
    config.refLabel?.(ref) ||
    ref.slice(0, ref.indexOf("/")) + " · " + ref.slice(-8);
  // The records the diagram or a card is linked to: each by name with its Remove, then the search
  // that Worklog opens to link another.
  function linked(obj) {
    html(side, "small", "Linked Worklog records");
    for (const ref of obj.refs) {
      const row = html(side, "div", null, { className: "link" });
      html(row, "a", refName(ref), { href: "#" + ref });
      button(row, "Remove", () =>
        change(() => (obj.refs = obj.refs.filter((r) => r !== ref))),
      ).ariaLabel = "Remove link to " + refName(ref);
    }
    if (config.pickRef)
      button(side, "Link a record…", async () => {
        const ref = await config.pickRef(obj.refs);
        if (ref && !obj.refs.includes(ref))
          change(() => (obj.refs = [...obj.refs, ref]));
      });
  }
  function field(obj, k, values) {
    if (k === "refs") return linked(obj);
    const label = html(side, "label", words[k]);
    const v = obj[k];
    if (values) {
      select(
        label,
        "Choose " + words[k].toLowerCase(),
        values,
        (s) => {
          if (s || k === "section") change(() => (obj[k] = s || null));
        },
        v || "",
      );
      return;
    }
    const input = html(
      label,
      ["description", "via", "source", "output"].includes(k)
        ? "textarea"
        : "input",
    );
    if (typeof v === "boolean") {
      input.type = "checkbox";
      input.checked = v;
    } else input.value = k === "via" ? JSON.stringify(v) : (v ?? "");
    input.onchange = () => {
      let next = input.value;
      if (typeof v === "number") {
        next = Number(next);
        if (!Number.isInteger(next) || (["w", "h"].includes(k) && next < 40))
          return note("Enter an integer, dimensions at least 40", true);
      }
      if (typeof v === "boolean") next = input.checked;
      if (k === "via") {
        try {
          next = JSON.parse(next);
          if (
            !Array.isArray(next) ||
            !next.every(
              (a) =>
                Array.isArray(a) && a.length === 2 && a.every(Number.isInteger),
            )
          )
            throw Error();
        } catch {
          return note("Use integer pairs such as [[100,200]]", true);
        }
      }
      if (["url", "manifest"].includes(k)) {
        if (next && !/^https?:\/\/\S+$/.test(next))
          return note("Use an HTTP or HTTPS address", true);
        next = next || null;
      }
      checkpoint();
      obj[k] = next;
      draw();
      toolbar();
    };
  }
  function properties() {
    const p = selected();
    if (!p) {
      html(side, "h3", "Diagram");
      for (const k of ["title", "description", "refs"]) field(doc, k);
      html(
        side,
        "p",
        "Click a card to edit it. Shift-click to select several. Drag the corner to resize. Positions snap to a 10-unit grid.",
      );
      for (const type of ["views", "sections", "edges"]) {
        const entries = doc[type].map((v) => [
          v.id,
          v.title || v.label || v.id,
        ]);
        if (entries.length)
          select(side, "Edit a " + names[type].toLowerCase(), entries, (id) => {
            if (id) {
              sel = [type, id];
              refresh();
            }
          });
      }
      return;
    }
    const type = sel[0];
    button(side, "← Diagram", () => {
      sel = null;
      refresh();
    });
    html(side, "small", names[type] + " · " + p.id).style.overflowWrap =
      "anywhere";
    const options = (values) => values.map((v) => [v, v]);
    if (type === "placements") {
      const c = component(p);
      button(
        side,
        "Connect to…",
        () => {
          connect = p.id;
          draw();
        },
        "primary",
      );
      button(side, "Place same component again", () =>
        change(() => {
          const q = { ...p, id: key(), y: p.y + p.h + 20 };
          doc.placements.push(q);
          sel = [type, q.id];
        }),
      );
      field(c, "title");
      field(c, "kind");
      field(c, "description");
      field(
        p,
        "section",
        doc.sections.map((s) => [s.id, s.title]),
      );
      for (const k of ["x", "y", "w", "h"]) field(p, k);
      for (const k of [
        "source",
        "output",
        "repo",
        "status",
        "trigger",
        "workload",
        "cron",
        "event",
        "url",
        "manifest",
        "refs",
      ])
        field(c, k);
    } else if (type === "edges") {
      field(p, "label");
      field(p, "kind", options(kinds));
      for (const k of ["start", "end"])
        field(
          p,
          k,
          doc.placements.map((q) => [q.id, component(q).title]),
        );
      for (const k of ["outPort", "inPort"])
        field(p, k, options(["top", "bottom", "left", "right"]));
      field(p, "via");
      button(side, "Add waypoint", () =>
        change(() => p.via.push([snap(x), snap(y)])),
      );
    } else
      for (const k of ["title", "description", "x", "y", "w", "h"]) field(p, k);
    if (type === "views") {
      html(side, "small", "Visible layers");
      for (const [id, name] of layerOptions()) {
        const label = html(side, "label", name);
        html(label, "input", null, {
          type: "checkbox",
          checked: !p.hidden.includes(id),
          onchange: (e) =>
            change(() => {
              p.hidden = e.target.checked
                ? p.hidden.filter((k) => k !== id)
                : [...p.hidden, id];
            }),
        });
      }
    }
    button(side, "Remove", remove);
  }

  function refs(obj) {
    for (const ref of obj.refs)
      html(side, "a", refName(ref) + (config.refLabel ? "" : " ↗"), {
        href: (config.offline ? "http://127.0.0.1:8877/" : "") + "#" + ref,
      });
  }
  function openView(v) {
    hidden = new Set(v.hidden);
    if (stage.clientWidth < 600) side.hidden = true;
    fit(v);
    panel();
  }
  function layerOptions() {
    return [
      ...doc.sections.map((s) => [s.id, s.title]),
      ...kinds.filter((k) => k !== "trace").map((k) => [":" + k, k]),
    ];
  }
  function panel() {
    side.replaceChildren();
    if (edit) return properties();
    if (trace) {
      const c = find("components", trace);
      button(side, "← All components", reset);
      html(side, "h3", c.title);
      for (const line of [
        c.description,
        [c.repo, c.status, c.trigger, c.cron].filter(Boolean).join(" · "),
        c.source && "From " + c.source,
        c.output && "To " + c.output,
        c.event,
      ])
        if (line) html(side, "p", line);
      for (const k of ["url", "manifest"])
        if (c[k])
          html(side, "a", k === "url" ? "Source ↗" : "Manifest ↗", {
            href: c[k],
            target: "_blank",
            rel: "noopener noreferrer",
          });
      refs(c);
      for (const [dir, label] of [
        ["up", "Upstream"],
        ["down", "Downstream"],
      ]) {
        html(side, "small", label);
        for (const [id, d] of links())
          if (dir === d)
            button(side, find("components", id).title, () => focus(id));
      }
      return;
    }
    // In Worklog the page names the diagram and what it is linked to; an export has no page.
    if (config.offline) html(side, "h3", doc.title);
    if (doc.description) html(side, "p", doc.description);
    if (config.offline) refs(doc);
    for (const v of doc.views) button(side, v.title, () => openView(v));
    const layers = html(side, "details");
    html(layers, "summary", "Layers and sections");
    for (const [id, title] of layerOptions()) {
      const l = html(layers, "label", " " + title);
      const input = html(l, "input", null, {
        type: "checkbox",
        checked: !hidden.has(id),
      });
      l.prepend(input);
      input.onchange = () => {
        if (input.checked) hidden.delete(id);
        else hidden.add(id);
        draw();
      };
    }
    const query = html(side, "input", null, {
      type: "search",
      placeholder: "Find a component…",
      value: filter.q || "",
    });
    for (const [k, every] of [
      ["repo", "All repositories"],
      ["status", "All statuses"],
      ["trigger", "All triggers"],
      ["kind", "All kinds"],
    ]) {
      const values = [
        ...new Set(doc.components.map((c) => c[k]).filter(Boolean)),
      ].sort();
      if (values.length)
        select(
          side,
          every,
          values.map((v) => [v, v]),
          (v) => {
            filter[k] = v;
            results();
          },
          filter[k],
        );
    }
    if (doc.components.some((c) => c.workload)) {
      const l = html(side, "label", "Workloads only");
      html(l, "input", null, {
        type: "checkbox",
        checked: !!filter.workload,
        onchange: (e) => {
          filter.workload = e.target.checked;
          results();
        },
      });
    }
    const list = html(side, "div");
    function results() {
      list.replaceChildren();
      const rows = doc.components.filter(match);
      html(list, "small", rows.length + " matches");
      for (const c of rows) button(list, c.title, () => focus(c.id));
      draw();
    }
    query.oninput = () => {
      filter.q = query.value;
      results();
    };
    query.onkeydown = (e) => {
      if (e.key === "Enter") list.querySelector("button")?.click();
    };
    results();
  }
  function zoomBy(scale, dx = 0, dy = 0) {
    activeView = null;
    const z = Math.max(0.001, Math.min(5, zoom * scale));
    x += dx * (1 / zoom - 1 / z);
    y += dy * (1 / zoom - 1 / z);
    zoom = z;
    draw();
  }
  button(bar, "☰", () => {
    side.hidden = !side.hidden;
    draw();
  }).title = "Toggle panel";
  button(bar, "−", () => zoomBy(0.8));
  const pct = button(bar, "100%", () => zoomBy(1 / zoom));
  button(bar, "+", () => zoomBy(1.25));
  button(bar, "Fit", () => fit());
  button(bar, "Reset", () => {
    reset();
    fit();
  });
  button(bar, "Full screen", () =>
    document.fullscreenElement
      ? document.exitFullscreen()
      : host.requestFullscreen(),
  );
  if (config.save) {
    const mode = button(bar, "Edit", () => {
      activeView = null;
      edit = !edit;
      save.hidden = !edit && !dirty;
      mode.textContent = edit ? "Explore" : "Edit";
      side.hidden = false;
      reset();
    });
    const save = button(
      bar,
      "Save",
      async () => {
        if (saving) return;
        saving = true;
        save.disabled = true;
        note("Saving…");
        const snapshot = structuredClone(doc);
        try {
          const rev = await config.save(snapshot);
          dirty = JSON.stringify(snapshot) !== JSON.stringify(doc);
          note(
            "Saved revision " + rev + (dirty ? " · newer changes pending" : ""),
          );
        } catch (e) {
          note(e.message, true);
        } finally {
          saving = false;
          save.disabled = false;
        }
      },
      "primary",
    );
    save.hidden = !dirty;
    if (config.draft)
      button(bar, "Discard draft", () => {
        dirty = false;
        config.discard();
      });
  }
  if (config.source) {
    const menu = select(
      bar,
      "Export",
      ["html", "svg", "png", "json"].map((k) => [k, k.toUpperCase()]),
      (fmt) => {
        if (fmt) exportFile(doc, fmt, config.source);
        menu.value = "";
      },
    );
  }
  stage.onwheel = (ev) => {
    ev.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomBy(
      Math.exp(-ev.deltaY * 0.0015),
      ev.clientX - r.left - r.width / 2,
      ev.clientY - r.top - r.height / 2,
    );
  };
  stage.onpointerdown = (ev) => {
    if (pointer) return;
    stage.focus();
    stage.setPointerCapture(ev.pointerId);
    const g = ev.target.closest("[data-group]");
    const resize = ev.target.hasAttribute("data-resize"),
      point = ev.target.getAttribute("data-point");
    if (!resize && point === null)
      sel = g ? [g.dataset.group, g.dataset.key] : null;
    const p = selected();
    if (edit && ev.shiftKey && sel?.[0] === "placements") {
      if (multi.has(p.id)) multi.delete(p.id);
      else multi.add(p.id);
      draw();
      return;
    }
    if (edit && connect && p?.component && p.id !== connect) {
      const id = key();
      change(() => {
        doc.edges.push({
          id,
          start: connect,
          end: p.id,
          label: "",
          kind: "flow",
          outPort: "right",
          inPort: "left",
          via: [],
        });
        connect = "";
        sel = ["edges", id];
      });
      return;
    }
    const move = edit && p && (p.w || point !== null);
    pointer = {
      id: ev.pointerId,
      x: ev.clientX,
      y: ev.clientY,
      ox: x,
      oy: y,
      move,
      resize,
      point,
      p,
      old: move ? structuredClone(doc) : null,
      origin: move ? structuredClone(p) : null,
    };
  };
  stage.onpointermove = (ev) => {
    if (!pointer || pointer.id !== ev.pointerId) return;
    const t = pointer,
      dx = (ev.clientX - t.x) / zoom,
      dy = (ev.clientY - t.y) / zoom;
    if (!t.drag && Math.abs(dx * zoom) + Math.abs(dy * zoom) < 4) return;
    t.drag = true;
    activeView = null;
    if (!t.move) {
      x = t.ox - dx;
      y = t.oy - dy;
    } else if (t.resize) {
      t.p.w = Math.max(80, snap(t.origin.w + dx));
      t.p.h = Math.max(50, snap(t.origin.h + dy));
    } else if (t.point !== null)
      t.p.via[t.point] = [
        snap(t.origin.via[t.point][0] + dx),
        snap(t.origin.via[t.point][1] + dy),
      ];
    else {
      t.p.x = snap(t.origin.x + dx);
      t.p.y = snap(t.origin.y + dy);
      if (sel[0] === "sections")
        for (const p of doc.placements.filter((q) => q.section === t.p.id)) {
          const orig = t.old.placements.find((q) => q.id === p.id);
          p.x = orig.x + t.p.x - t.origin.x;
          p.y = orig.y + t.p.y - t.origin.y;
        }
    }
    draw();
  };
  stage.onpointerup = stage.onpointercancel = (ev) => {
    if (!pointer || ev.pointerId !== pointer.id) return;
    const t = pointer;
    pointer = null;
    if (t.drag && t.move) checkpoint(t.old);
    if (!t.drag && !edit && t.p?.component) focus(t.p.component);
    else if (edit) {
      side.hidden = false;
      refresh();
    }
  };
  const keys = (e) => {
    if (e.key === "Escape") {
      reset();
      return;
    }
    if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
    if (edit && e.ctrlKey && e.key === "z") {
      e.preventDefault();
      history(undo, redo);
    }
    if (edit && e.ctrlKey && e.key === "y") {
      e.preventDefault();
      history(redo, undo);
    }
    if (edit && e.key === "Delete") remove();
    if (e.key === "+" || e.key === "=") zoomBy(1.25);
    if (e.key === "-") zoomBy(0.8);
    if (e.key === "f") fit();
  };
  wrap.onkeydown = keys;
  const warn = (e) => {
    if (dirty) {
      config.stash?.(doc);
      e.preventDefault();
      e.returnValue = true;
    }
  };
  window.addEventListener("beforeunload", warn);
  const observer = new ResizeObserver(() => draw(true));
  observer.observe(stage);
  // The canvas follows the theme when Settings or the system changes it.
  const restyle = () => {
    skin();
    draw(true);
  };
  const system = matchMedia("(prefers-color-scheme: dark)");
  system.addEventListener("change", restyle);
  const chosen = new MutationObserver(restyle);
  chosen.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  side.hidden = host.clientWidth < 700;
  toolbar();
  panel();
  fit(config.box || all());
  if (config.focus) focus(config.focus);
  return () => {
    if (dirty) config.stash?.(doc);
    observer.disconnect();
    chosen.disconnect();
    system.removeEventListener("change", restyle);
    window.removeEventListener("beforeunload", warn);
    root.replaceChildren();
  };
}
export function standalone({ doc, box, format }) {
  const host = document.querySelector("main");
  document.title = doc.title;
  if (format === "html") {
    host.style.height = "100dvh";
    mount(host, doc, { box, offline: true });
    return;
  }
  const result = picture(doc, { box }),
    [w, h] = size(result.box);
  result.svg.setAttribute("width", w);
  result.svg.setAttribute("height", h);
  host.append(result.svg);
  html(
    document.body,
    "pre",
    JSON.stringify({
      size: [w, h].join(","),
      issues: result.issues,
      svg: format === "svg" ? serialize(result.svg) : "",
    }),
    { id: "result", hidden: true },
  );
}
