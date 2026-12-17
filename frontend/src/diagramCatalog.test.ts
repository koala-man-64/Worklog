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

  it("includes AI, Azure, GCP, and core dev icons with labels and search tags", () => {
    const counts = new Map<string, number>();
    for (const icon of catalog.icons) {
      expect(icon.label.length).toBeGreaterThan(0);
      expect(icon.tags.length).toBeGreaterThan(0);
      counts.set(icon.category, (counts.get(icon.category) ?? 0) + 1);
    }
    expect(counts.get("ai")).toBeGreaterThanOrEqual(20);
    expect(counts.get("azure")).toBeGreaterThanOrEqual(20);
    expect(counts.get("gcp")).toBeGreaterThanOrEqual(20);
    expect(counts.get("dev")).toBeGreaterThanOrEqual(15);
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
