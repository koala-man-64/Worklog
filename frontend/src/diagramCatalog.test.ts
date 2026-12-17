import { beforeAll, describe, expect, it, vi } from "vitest";
import { catalog, palette, thumbnail } from "../diagram.js";
import openapiRaw from "../../docs/openapi.json?raw";

const openapi = JSON.parse(openapiRaw) as {
  components: {
    schemas: Record<
      string,
      {
        properties: Record<
          string,
          { enum?: string[]; pattern?: string }
        >;
      }
    >;
  };
};

beforeAll(() => {
  // jsdom has no 2D canvas text layout engine; supply a deterministic width estimator.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    (() => ({
      font: "",
      measureText: (text: string) => ({ width: text.length * 8 }),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext,
  );
});

describe("diagram styling catalog parity", () => {
  it("matches the backend OpenAPI schema for shapes, colors, line styles, routings, directions, and icons", () => {
    const schemas = openapi.components.schemas;
    expect(catalog.shapes).toEqual(schemas.Component.properties.shape.enum);
    expect(catalog.lineStyles).toEqual(
      schemas.Edge.properties.lineStyle.enum?.filter(Boolean),
    );
    expect(catalog.routings).toEqual(
      schemas.Edge.properties.routing.enum?.filter(Boolean),
    );
    expect(catalog.directions).toEqual(
      schemas.Edge.properties.direction.enum,
    );
    const schemaIcons = schemas.Component.properties.icon.enum?.filter(Boolean);
    expect(catalog.icons.map((i) => i.id)).toEqual(schemaIcons);
    expect(schemas.Frame.properties.icon.enum?.filter(Boolean)).toEqual(
      schemaIcons,
    );
    const pattern = schemas.Component.properties.color.pattern ?? "";
    for (const color of catalog.colors) {
      expect(pattern).toContain(color);
    }
  });

  it("defines light and dark hex tokens for every named palette color", () => {
    for (const mode of ["light", "dark"] as const) {
      expect(Object.keys(palette[mode]).sort()).toEqual(
        [...catalog.colors].sort(),
      );
      for (const color of catalog.colors) {
        for (const role of ["fill", "stroke", "ink", "badge"] as const) {
          expect(palette[mode][color][role]).toMatch(/^#[0-9a-f]{6}$/i);
        }
      }
    }
  });

  it("includes separate icons across all 9 categories with unique labels, tags, and valid accents", () => {
    const counts = new Map<string, number>();
    const labels = new Set<string>();
    const categoryIds = new Set(catalog.categories.map((c) => c.id));
    for (const icon of catalog.icons) {
      expect(icon.label.length).toBeGreaterThan(0);
      expect(icon.tags.length).toBeGreaterThan(0);
      expect(categoryIds.has(icon.category)).toBe(true);
      expect(icon.id.startsWith(icon.category + "-")).toBe(true);
      expect(palette.light[icon.accent]).toBeDefined();
      expect(palette.dark[icon.accent]).toBeDefined();
      const norm = icon.label.trim().toLowerCase();
      expect(labels.has(norm), `Duplicate label: ${icon.label}`).toBe(false);
      labels.add(norm);
      counts.set(icon.category, (counts.get(icon.category) ?? 0) + 1);
    }
    expect(catalog.categories.map((c) => c.id)).toEqual([
      "ai",
      "azure",
      "gcp",
      "aws",
      "provider",
      "data",
      "infra",
      "tech",
      "dev",
    ]);
    expect(counts.get("ai")).toBeGreaterThanOrEqual(40);
    expect(counts.get("azure")).toBeGreaterThanOrEqual(65);
    expect(counts.get("gcp")).toBeGreaterThanOrEqual(50);
    expect(counts.get("aws")).toBeGreaterThanOrEqual(55);
    expect(counts.get("provider")).toBeGreaterThanOrEqual(35);
    expect(counts.get("data")).toBeGreaterThanOrEqual(35);
    expect(counts.get("infra")).toBeGreaterThanOrEqual(40);
    expect(counts.get("tech")).toBeGreaterThanOrEqual(40);
    expect(counts.get("dev")).toBeGreaterThanOrEqual(25);
  });

  it("renders a unique vector glyph for every single icon in the catalog", () => {
    document.documentElement.dataset.theme = "light";
    const components = catalog.icons.map((icon, index) => ({
      id: "ic-" + index,
      title: icon.label,
      kind: "Service",
      shape: "card",
      color: "",
      icon: icon.id,
      description: "",
      source: "",
      output: "",
      url: null,
      manifest: null,
      refs: [],
      repo: "",
      status: "",
      trigger: "",
      cron: "",
      event: "",
      workload: false,
    }));
    const placements = components.map((c, index) => ({
      id: "ip-" + index,
      component: c.id,
      section: null,
      x: (index % 20) * 260,
      y: Math.floor(index / 20) * 140,
      w: 240,
      h: 120,
    }));
    const host = document.createElement("div");
    thumbnail(host, {
      format: 1,
      title: "All Icons",
      description: "",
      refs: [],
      components,
      placements,
      edges: [],
      sections: [],
      annotations: [],
      views: [],
    });
    const iconSvgs = [
      ...host.querySelectorAll("svg[viewBox='0 0 24 24']"),
    ];
    expect(iconSvgs).toHaveLength(catalog.icons.length);
    const signatures = new Map<string, string>();
    for (const [index, svgEl] of iconSvgs.entries()) {
      expect(
        svgEl.querySelectorAll("path, circle, rect, ellipse, polygon").length,
        catalog.icons[index].id,
      ).toBeGreaterThan(0);
      // Normalize stroke/fill color so geometric identity is checked independently of accent color.
      const normalized = svgEl.innerHTML
        .replace(/fill="[^"]+"/g, 'fill="C"')
        .replace(/stroke="[^"]+"/g, 'stroke="C"');
      const existing = signatures.get(normalized);
      expect(
        existing,
        `Icons ${existing} and ${catalog.icons[index].id} share identical geometry`,
      ).toBeUndefined();
      signatures.set(normalized, catalog.icons[index].id);
    }
  });
});

describe("diagram SVG rendering", () => {
  it.each(["light", "dark"] as const)(
    "renders every shape, named and hex color, edge style, direction, and icon in %s theme",
    (mode) => {
      document.documentElement.dataset.theme = mode;
      const components = catalog.shapes.map((shape, index) => ({
        id: "c" + index,
        title: shape + " node",
        kind: "Service",
        shape,
        color:
          index === 0
            ? "#0078d4"
            : catalog.colors[index % catalog.colors.length],
        icon: catalog.icons[(index * 7) % catalog.icons.length].id,
        description: "Node " + shape,
        source: "",
        output: "",
        url: null,
        manifest: null,
        refs: [],
        repo: "",
        status: "",
        trigger: "",
        cron: "",
        event: "",
        workload: false,
      }));
      const placements = components.map((c, index) => ({
        id: "p" + index,
        component: c.id,
        section: index < 2 ? "sec-1" : null,
        x: 40 + (index % 4) * 340,
        y: 80 + Math.floor(index / 4) * 240,
        w: 280,
        h: 170,
      }));
      const edges = catalog.lineStyles.map((lineStyle, index) => ({
        id: "e" + index,
        start: "p" + index,
        end: "p" + (index + 1),
        label: lineStyle,
        kind: "flow",
        color: index === 0 ? "#1a73e8" : catalog.colors[index],
        lineStyle,
        routing: catalog.routings[index % catalog.routings.length],
        direction: catalog.directions[index % catalog.directions.length],
        outPort: "right",
        inPort: "left",
        via: [],
      }));
      const doc = {
        format: 1,
        title: "Showcase",
        description: "",
        refs: [],
        components,
        placements,
        edges,
        sections: [
          {
            id: "sec-1",
            title: "Azure AI Zone",
            description: "Styled cloud boundary",
            x: 10,
            y: 10,
            w: 700,
            h: 280,
            color: "azure",
            icon: "azure-cloud",
          },
        ],
        annotations: [
          {
            id: "note-1",
            title: "Guardrails",
            description: "Policy check",
            x: 10,
            y: 820,
            w: 320,
            h: 120,
            color: "amber",
            icon: "ai-guardrails",
          },
        ],
        views: [],
      };
      const host = document.createElement("div");
      thumbnail(host, doc);
      const svg = host.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg!.querySelectorAll("g[data-group=placements]")).toHaveLength(
        catalog.shapes.length,
      );
      expect(svg!.querySelectorAll("g[data-group=edges]")).toHaveLength(
        catalog.lineStyles.length,
      );
      // Nested icon SVGs appear on components, the section, and the note.
      expect(svg!.querySelectorAll("svg[viewBox='0 0 24 24']").length).toBe(
        components.length + 2,
      );
      // Forward, backward, and bidirectional arrows generate both start and end markers.
      expect(svg!.querySelectorAll("marker[id^='arr-end-']").length).toBeGreaterThan(0);
      expect(svg!.querySelectorAll("marker[id^='arr-start-']").length).toBeGreaterThan(0);
      // Shapes include polygons (diamond/hexagon/parallelogram) and ellipses (circle/cylinder/queue).
      expect(svg!.querySelectorAll("polygon").length).toBeGreaterThanOrEqual(3);
      expect(svg!.querySelectorAll("ellipse").length).toBeGreaterThanOrEqual(3);
    },
  );
});
