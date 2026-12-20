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
const shapeList = [
  ["card", "Card"],
  ["rectangle", "Rectangle"],
  ["rounded", "Rounded box"],
  ["pill", "Pill"],
  ["cylinder", "Cylinder (Database)"],
  ["diamond", "Diamond (Decision)"],
  ["hexagon", "Hexagon (Service)"],
  ["parallelogram", "Parallelogram (Data)"],
  ["cloud", "Cloud"],
  ["document", "Document"],
  ["circle", "Circle / Oval"],
  ["queue", "Queue (Pipe)"],
];
const lineStyleList = [
  ["", "Default (from kind)"],
  ["solid", "Solid"],
  ["dashed", "Dashed"],
  ["dotted", "Dotted"],
  ["dash-dot", "Dash-dot"],
  ["thick", "Thick"],
  ["double", "Double rail"],
];
const routingList = [
  ["orthogonal", "Orthogonal"],
  ["straight", "Straight"],
  ["curved", "Curved"],
];
const directionList = [
  ["forward", "Forward (→)"],
  ["backward", "Backward (←)"],
  ["both", "Bidirectional (↔)"],
  ["none", "Undirected (—)"],
];
const colorList = [
  ["slate", "Slate"],
  ["teal", "Teal"],
  ["blue", "Blue"],
  ["azure", "Azure"],
  ["gcp", "GCP"],
  ["aws", "AWS"],
  ["cyan", "Cyan"],
  ["green", "Green"],
  ["emerald", "Emerald"],
  ["amber", "Amber"],
  ["orange", "Orange"],
  ["red", "Red"],
  ["rose", "Rose"],
  ["purple", "Purple"],
  ["indigo", "Indigo"],
];
export const palette = {
  light: {
    slate: {
      fill: "#f1f3f5",
      stroke: "#64748b",
      ink: "#334155",
      badge: "#e2e8f0",
    },
    teal: {
      fill: "#eaf3f0",
      stroke: "#27675d",
      ink: "#194d45",
      badge: "#d6ede5",
    },
    blue: {
      fill: "#edf4fd",
      stroke: "#2563eb",
      ink: "#1d4ed8",
      badge: "#dbeafe",
    },
    azure: {
      fill: "#e8f4fd",
      stroke: "#0078d4",
      ink: "#005a9e",
      badge: "#cfe8fc",
    },
    gcp: {
      fill: "#ebf2fe",
      stroke: "#1a73e8",
      ink: "#1558b0",
      badge: "#d2e3fc",
    },
    aws: {
      fill: "#fff4e5",
      stroke: "#d96b00",
      ink: "#8f4400",
      badge: "#fde2bc",
    },
    cyan: {
      fill: "#e8f7fa",
      stroke: "#0891b2",
      ink: "#0e7490",
      badge: "#cffafe",
    },
    green: {
      fill: "#ebf7ee",
      stroke: "#1e8e3e",
      ink: "#137333",
      badge: "#d4f0dc",
    },
    emerald: {
      fill: "#e8f7f1",
      stroke: "#059669",
      ink: "#047857",
      badge: "#d1fae5",
    },
    amber: {
      fill: "#fef6e4",
      stroke: "#d97706",
      ink: "#92400e",
      badge: "#fde6b0",
    },
    orange: {
      fill: "#fff1e6",
      stroke: "#ea580c",
      ink: "#9a3412",
      badge: "#fed7aa",
    },
    red: {
      fill: "#fdeceb",
      stroke: "#c0392b",
      ink: "#8c2318",
      badge: "#fad4d0",
    },
    rose: {
      fill: "#fdf0f3",
      stroke: "#e11d48",
      ink: "#9f1239",
      badge: "#ffe4e6",
    },
    purple: {
      fill: "#f4f0fe",
      stroke: "#7c3aed",
      ink: "#5b21b6",
      badge: "#ede9fe",
    },
    indigo: {
      fill: "#eef1fe",
      stroke: "#4f46e5",
      ink: "#3730a3",
      badge: "#e0e7ff",
    },
  },
  dark: {
    slate: {
      fill: "#282e34",
      stroke: "#94a3b8",
      ink: "#cbd5e1",
      badge: "#334155",
    },
    teal: {
      fill: "#1d352e",
      stroke: "#52a38c",
      ink: "#9bcbb8",
      badge: "#24473c",
    },
    blue: {
      fill: "#1b2944",
      stroke: "#60a5fa",
      ink: "#bfdbfe",
      badge: "#1e3a5f",
    },
    azure: {
      fill: "#142b42",
      stroke: "#4da6ff",
      ink: "#a8d4ff",
      badge: "#193c5c",
    },
    gcp: {
      fill: "#172a46",
      stroke: "#669df6",
      ink: "#aecbfa",
      badge: "#1f3a60",
    },
    aws: {
      fill: "#3a2410",
      stroke: "#ff9900",
      ink: "#ffd08a",
      badge: "#523214",
    },
    cyan: {
      fill: "#14323b",
      stroke: "#22d3ee",
      ink: "#a5f3fc",
      badge: "#164e63",
    },
    green: {
      fill: "#183422",
      stroke: "#5bb974",
      ink: "#a8dab5",
      badge: "#1f472d",
    },
    emerald: {
      fill: "#15352b",
      stroke: "#34d399",
      ink: "#a7f3d0",
      badge: "#1b4a3b",
    },
    amber: {
      fill: "#3b2a12",
      stroke: "#f59e0b",
      ink: "#fde68a",
      badge: "#523814",
    },
    orange: {
      fill: "#3e2314",
      stroke: "#fb923c",
      ink: "#fed7aa",
      badge: "#593019",
    },
    red: {
      fill: "#3f1d1a",
      stroke: "#e56b5b",
      ink: "#ffb4a6",
      badge: "#582420",
    },
    rose: {
      fill: "#3e1a27",
      stroke: "#fb7185",
      ink: "#fecdd3",
      badge: "#572136",
    },
    purple: {
      fill: "#2b2049",
      stroke: "#a78bfa",
      ink: "#ddd6fe",
      badge: "#3c2a66",
    },
    indigo: {
      fill: "#1f244b",
      stroke: "#818cf8",
      ink: "#c7d2fe",
      badge: "#2b3266",
    },
  },
};
const iconCategories = [
  ["ai", "AI"],
  ["azure", "Azure"],
  ["gcp", "GCP"],
  ["aws", "AWS"],
  ["provider", "Providers"],
  ["data", "Data"],
  ["infra", "Infra"],
  ["tech", "Tech"],
  ["dev", "Core"],
];
const categoryAccent = {
  ai: "purple",
  azure: "azure",
  gcp: "gcp",
  aws: "aws",
  provider: "cyan",
  data: "blue",
  infra: "slate",
  tech: "indigo",
  dev: "teal",
};
// 24x24 vector icon suite covering AI, Azure, GCP, AWS, cloud/SaaS providers, data, infra, tech, and core primitives.
// Primitives: "M..." = stroked path, ["f", d] = filled path, ["c", cx, cy, r] = circle,
// ["cf", cx, cy, r] = filled dot, ["r", x, y, w, h, rx] = rect, ["rf", x, y, w, h, rx] = filled rect,
// ["e", cx, cy, rx, ry, rot?] = ellipse, ["p", points] = polygon, ["pf", points] = filled polygon.
const iconDefs = [
  // AI, ML & LLM ecosystem
  ["ai-llm","LLM / Model","ai","foundation genai gpt claude gemini language model",["M12 2.5L14.2 9.8L21.5 12L14.2 14.2L12 21.5L9.8 14.2L2.5 12L9.8 9.8Z",["cf",18.5,5.5,1.3],["cf",5.5,18.5,1]]],
  ["ai-agent","AI Agent","ai","bot autonomous assistant copilot",[["r",4.5,8,15,11.5,3],"M12 8V4.5",["c",12,3.5,1.2],["cf",9.2,13.2,1.3],["cf",14.8,13.2,1.3],"M9.5 16.5h5"]],
  ["ai-multi-agent","Multi-Agent","ai","swarm team crew agents collaboration",[["c",12,5.5,2.5],["c",6,17.5,2.5],["c",18,17.5,2.5],"M10.8 7.8L7.2 15.2M13.2 7.8L16.8 15.2M8.5 17.5h7"]],
  ["ai-orchestrator","Orchestrator","ai","coordinator planner router workflow",["M12 8.5L15.5 12L12 15.5L8.5 12Z","M12 8.5V4M12 15.5V20M8.5 12H4M15.5 12H20",["cf",12,3.5,1.4],["cf",12,20.5,1.4],["cf",3.5,12,1.4],["cf",20.5,12,1.4]]],
  ["ai-rag","RAG / Retrieval","ai","retrieval augmented search context documents",["M13 3.5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h4.5M8 8.5h4M8 12h2.5",["c",15,14.5,3.5],"M17.6 17.1L20.5 20","M17.5 4.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"]],
  ["ai-vector-db","Vector DB","ai","pinecone qdrant pgvector milvus weaviate embeddings",["M5 6.5c0 1.7 3.1 3 7 3s7-1.3 7-3-3.1-3-7-3-7 1.3-7 3Z","M5 6.5v11c0 1.7 3.1 3 7 3s7-1.3 7-3v-11","M8.5 16l3-3.5 2.5 2 2.5-3",["cf",8.5,16,1],["cf",11.5,12.5,1],["cf",16.5,11.5,1]]],
  ["ai-embeddings","Embeddings","ai","vector space semantic latent clusters",["M4.5 19.5V5M4.5 19.5H19.5M4.5 19.5L10 14",["cf",11,8,1.5],["cf",15.5,7,1.5],["cf",17.5,11.5,1.5],["cf",13.5,13,1.5],"M11 8l4.5-1 2 4.5-4 1.5z"]],
  ["ai-prompt","Prompt","ai","system prompt instructions template",[["r",3.5,5,17,14,2.5],"M7.5 10l2.8 2.2-2.8 2.2M11.8 14.4h3.2","M16.8 7.2l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5z"]],
  ["ai-mcp","MCP Server","ai","model context protocol tool server connector",["M4 12h4.5M8.5 9v6M8.5 10.5h3a2 2 0 0 1 0 3h-3","M13.5 12h2.5M16 12l2.5-4M16 12l2.5 4",["c",19.5,7,1.5],["c",19.5,17,1.5]]],
  ["ai-tool","Tool / Function","ai","function calling plugin wrench api",["M6 6.5C4.5 6.5 4.5 8 4.5 10c0 1.2-1 2-1.5 2 .5 0 1.5.8 1.5 2 0 2 0 3.5 1.5 3.5","M18 6.5c1.5 0 1.5 1.5 1.5 3.5 0 1.2 1 2 1.5 2-.5 0-1.5.8-1.5 2 0 2 0 3.5-1.5 3.5","M14.7 8.8a2.7 2.7 0 0 0-3.5 3.5l-2.7 2.7 1.5 1.5 2.7-2.7a2.7 2.7 0 0 0 3.5-3.5l-1.5 1.5-1.5-1.5z"]],
  ["ai-memory","Memory / Context","ai","state history context window episodic",["M12 4L3.5 8.5 12 13l8.5-4.5L12 4Z","M3.5 12.5L12 17l8.5-4.5","M3.5 16.5L12 21l8.5-4.5"]],
  ["ai-guardrails","Guardrails","ai","safety moderation policy filter alignment",["M12 3.5l7 3v5.5c0 4.6-3 7.8-7 9-4-1.2-7-4.4-7-9V6.5l7-3Z","M9 12.2l2.2 2.3 4.3-4.5"]],
  ["ai-eval","Eval / Benchmark","ai","evaluation testing rubric judge metrics",[["r",5,4.5,14,16,2],"M9 4.5V3.5h6v1","M8.5 16v-3M12 16v-5.5M15.5 16v-4","M9 9.5l1.5 1.5 3-3"]],
  ["ai-training","Fine-Tuning","ai","training rlhf lora dataset epochs",["M4 19.5h16M4 4.5v15","M6.5 16.5C9 16 10.5 10 13 9.5s4-1 6-4",["cf",13,9.5,1.4],["cf",19,5.5,1.4]]],
  ["ai-inference","Inference","ai","serving endpoint vllm tgi streaming",["M13 3.5L6.5 13h5l-1 7.5L17.5 11h-5l.5-7.5Z"]],
  ["ai-gpu","GPU / TPU","ai","cuda nvidia tensor tpu hardware accelerator",[["r",7,7,10,10,1.8],"M12 7v10M7 12h10","M9.5 4v3M14.5 4v3M9.5 17v3M14.5 17v3M4 9.5h3M4 14.5h3M17 9.5h3M17 14.5h3"]],
  ["ai-knowledge-graph","Knowledge Graph","ai","ontology neo4j entities relations semantic",[["c",12,12,2.4],["c",5.5,6.5,1.8],["c",18.5,6.5,1.8],["c",6,18,1.8],["c",18,18,1.8],"M10.2 10.2L7 7.8M13.8 10.2L17 7.8M10.3 13.8L7.3 16.6M13.7 13.8L16.7 16.6"]],
  ["ai-vision","Vision / Multimodal","ai","image ocr camera video multimodal",["M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5A1.5 1.5 0 0 1 18.5 20H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16","M5.5 12s2.8-4 6.5-4 6.5 4 6.5 4-2.8 4-6.5 4-6.5-4-6.5-4Z",["c",12,12,1.8]]],
  ["ai-speech","Speech / Audio","ai","tts stt voice transcription realtime",["M4.5 10v4M8 7.5v9M12 4.5v15M16 7.5v9M19.5 10v4"]],
  ["ai-gateway","AI Gateway","ai","router proxy rate limit fallback litellm",["M3.5 12h4.5M13.5 12h6.5M17.5 9.5L20 12l-2.5 2.5","M12 9.5L15 6h4.5M12 14.5L15 18h4.5","M10.8 8.5L14 12l-3.2 3.5L7.6 12Z"]],
  ["ai-openai","OpenAI","ai","chatgpt gpt codex o1 o3 o4 whisper dall-e provider",["M12 3.8a3.2 3.2 0 0 1 3.1 2.4l-3.1 1.8V3.8Z","M19.1 7.9a3.2 3.2 0 0 1-1.2 4.3l-2.7-1.6 3.9-2.7Z","M19.1 16.1a3.2 3.2 0 0 1-4.3 1.2l-.1-3.1 4.4 1.9Z","M12 20.2a3.2 3.2 0 0 1-3.1-2.4l3.1-1.8v4.2Z","M4.9 16.1a3.2 3.2 0 0 1 1.2-4.3l2.7 1.6-3.9 2.7Z","M4.9 7.9a3.2 3.2 0 0 1 4.3-1.2l.1 3.1-4.4-1.9Z",["c",12,12,3.2]],"emerald"],
  ["ai-anthropic","Anthropic / Claude","ai","claude sonnet opus haiku anthropic provider llm",["M4.5 18.5L9.5 5.5l5 13M6.6 14h5.8","M14.5 5.5l5 13"],"amber"],
  ["ai-google-ai","Google DeepMind","ai","google ai studio deepmind gemma palm provider",["M12 3.5a8.5 8.5 0 1 0 8.5 8.5","M12 12h8.5","M16.5 4l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9Z"],"gcp"],
  ["ai-meta-llama","Meta Llama","ai","meta facebook llama open weights llm provider",["M8.5 8C5.5 8 4 10.2 4 12.8c0 2.5 1.5 4.2 3.8 4.2 2.6 0 4.2-3 5.2-5 1-2 2.4-4 4.5-4 2 0 3.2 1.6 3.2 3.8 0 2.5-1.4 4.7-3.8 4.7-2 0-3.3-1.4-4.4-3.3"],"blue"],
  ["ai-mistral","Mistral AI","ai","mistral mixtral codestral le chat open weights provider",[["rf",4,5,3,14,0.5],["rf",17,5,3,14,0.5],["rf",7.5,8.5,3,3.5,0.5],["rf",13.5,8.5,3,3.5,0.5],["rf",10.5,11.5,3,4.5,0.5]],"orange"],
  ["ai-xai","xAI / Grok","ai","xai grok elon llm provider",["M5 19L19 5","M6 5l5.5 6.5M13 13l5 6","M19.5 11v8"],"slate"],
  ["ai-cohere","Cohere","ai","cohere command rerank embed enterprise llm provider",["M5 10.5a4.5 4.5 0 0 1 4.5-4.5h5a3.5 3.5 0 0 1 0 7h-5a4.5 4.5 0 0 1-4.5-2.5Z",["c",16.5,16.5,3],["c",8,16.5,2.5]],"teal"],
  ["ai-deepseek","DeepSeek","ai","deepseek r1 v3 reasoning whale open weights provider",["M4.5 14c1-4.5 4.8-7.5 9.5-7.5 3.5 0 5.5 2 6 4.5-2 0-3.5.8-4.5 2 1.2 1.5 1.8 3.2 1.5 4.8-3.8.5-9-.5-12.5-3.8Z",["cf",15.5,9.8,1],"M4.5 14L3 11.5M4.5 14l-1.5 2.5"],"blue"],
  ["ai-huggingface","Hugging Face","ai","hf transformers hub models datasets spaces provider",[["c",12,11.5,7],["cf",9.5,10,1.1],["cf",14.5,10,1.1],"M9 13.5c1 1.5 5 1.5 6 0","M5 16.5l2 2.5 2.5-1.5M19 16.5l-2 2.5-2.5-1.5"],"amber"],
  ["ai-groq","Groq","ai","groq lpu fast inference chip provider",["M17.5 12a5.5 5.5 0 1 0-1.6 3.9","M17.5 12v6.5a2.5 2.5 0 0 1-5 0","M12 12h5.5"],"orange"],
  ["ai-ollama","Ollama","ai","local llm runner llama gguf inference",["M8.5 9V5a1.5 1.5 0 0 1 3 0v3.2M12.5 8.2V5a1.5 1.5 0 0 1 3 0v4","M6.5 12.5c0-2.5 2-4.3 5.5-4.3s5.5 1.8 5.5 4.3c0 4-2.2 6.8-5.5 6.8s-5.5-2.8-5.5-6.8Z",["cf",10,12.2,1],["cf",14,12.2,1],"M11 15.2h2"],"slate"],
  ["ai-vllm","vLLM","ai","pagedattention serving engine gpu inference",["M4.5 6L10.5 19L16.5 6","M13 6l3.5 8L20 6","M7.5 12.5h5.5"],"cyan"],
  ["ai-langchain","LangChain","ai","chains agents framework llm python js",["M9.5 14.5l-2 2a3.2 3.2 0 0 1-4.5-4.5l3-3a3.2 3.2 0 0 1 4.5 0","M14.5 9.5l2-2a3.2 3.2 0 0 1 4.5 4.5l-3 3a3.2 3.2 0 0 1-4.5 0","M9.5 14.5l5-5"],"emerald"],
  ["ai-langgraph","LangGraph","ai","stateful agent graph cycles workflow checkpoint",[["c",6,7,2.2],["c",18,7,2.2],["c",12,17.5,2.2],"M8.2 7h7.6M16.8 9L13.2 15.5M10.8 15.5L7.2 9","M13.5 5.2L15.8 7l-2.3 1.8"],"teal"],
  ["ai-llamaindex","LlamaIndex","ai","rag indexing documents retrieval framework",[["r",4.5,4,15,16,2],"M8.5 8h7M8.5 12h7M8.5 16h4.5",["cf",16.5,16,1.4]],"purple"],
  ["ai-pytorch","PyTorch","ai","torch deep learning neural network python ml",["M15.8 7.5a6.5 6.5 0 1 1-7.6 0L12 3.8",["cf",15.2,5.5,1.3]],"orange"],
  ["ai-tensorflow","TensorFlow","ai","tf keras deep learning google ml",["M12 3.5L4.5 7.8v3.4L9.5 8.5V20l2.5 1.4 2.5-1.4v-5l3 1.7v-3.2l-3-1.7V8.5l5 2.7V7.8Z"],"amber"],
  ["ai-ray","Ray","ai","distributed compute ml training serve anyscale",[["r",3.5,5,17,14,2.5],"M7 15l3.5-5.5 3.5 3.5 3-5","M14.5 8H17v2.5"],"cyan"],
  ["ai-mlflow","MLflow","ai","experiment tracking model registry mlops",["M19.5 12a7.5 7.5 0 1 1-2.5-5.6","M15 4.5l2.5 2-2.5 2","M8.5 15V9.5l3.5 3.5 3.5-3.5V15"],"blue"],
  ["ai-wandb","Weights & Biases","ai","wandb sweeps experiments mlops tracking",[["cf",6.5,8.5,1.8],["cf",12,8.5,1.8],["cf",17.5,8.5,1.8],["cf",9.2,15.5,1.8],["cf",14.8,15.5,1.8],"M6.5 8.5L9.2 15.5L12 8.5L14.8 15.5L17.5 8.5"],"amber"],
  ["ai-jupyter","Jupyter","ai","notebook ipynb python data science lab",["M5 10c2.2-3 11.8-3 14 0","M5 14c2.2 3 11.8 3 14 0",["cf",17.5,5.5,1.6],["cf",6.5,18.5,1.4],["cf",17,18.5,1]],"orange"],
  ["ai-onnx","ONNX","ai","onnx runtime open neural network exchange inference",[["c",8,9,3.2],["c",16,9,3.2],["c",8,16,3.2],["c",16,16,3.2],"M10.4 11.2l3.2 2.6M13.6 11.2l-3.2 2.6"],"indigo"],
  // Microsoft Azure
  ["azure-cloud","Azure Cloud","azure","microsoft subscription resource group region",["M6.5 18.5h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 9.2 3.8 3.8 0 0 0 6.5 18.5Z","M9.5 15.5l2.5-5.5 2.8 5.5M10.7 13.8h3.1"]],
  ["azure-openai","Azure OpenAI","azure","openai gpt models cognitive chatgpt",["M12 3L19.5 7.3v9.4L12 21l-7.5-4.3V7.3Z","M12 7.5l1.3 3.2 3.2 1.3-3.2 1.3L12 16.5l-1.3-3.2-3.2-1.3 3.2-1.3Z"]],
  ["azure-aks","Azure AKS","azure","kubernetes k8s cluster pods helm",["M12 3.5l7 3.4 1.7 7.6-4.8 6h-7.8l-4.8-6 1.7-7.6Z",["c",12,12,2.6],"M12 3.5v5.9M19 6.9l-4.7 3.6M15.9 20.5l-2.4-6M8.1 20.5l2.4-6M5 6.9l4.7 3.6"]],
  ["azure-container-apps","Container Apps","azure","aca serverless containers revision dapr",["M12 3.5L16 5.8v4.4L12 12.5 8 10.2V5.8Z","M7.5 11.5L11.5 13.8v4.4L7.5 20.5 3.5 18.2v-4.4Z","M16.5 11.5L20.5 13.8v4.4L16.5 20.5 12.5 18.2v-4.4Z"]],
  ["azure-functions","Azure Functions","azure","serverless faas flex consumption trigger",["M6.5 7.5L3 12l3.5 4.5M17.5 7.5L21 12l-3.5 4.5","M13 5L8.5 13h4l-1.5 6 4.5-8h-4L13 5Z"]],
  ["azure-app-service","App Service","azure","webapp hosting web api site",[["c",12,12,7.5],"M4.5 12h15M12 4.5c2.4 2.2 3.4 4.8 3.4 7.5s-1 5.3-3.4 7.5c-2.4-2.2-3.4-4.8-3.4-7.5S9.6 6.7 12 4.5Z"]],
  ["azure-vm","Azure VM","azure","virtual machine compute server iaas",[["r",3.5,4.5,17,12,2],"M8.5 20h7M12 16.5V20","M12 7.5l3 1.7v3.4l-3 1.7-3-1.7V9.2Z","M12 10.9l3-1.7M12 10.9l-3-1.7M12 10.9v3.4"]],
  ["azure-storage","Storage Account","azure","storage account blob files queue table",[["r",4,4.5,16,15,2],"M4 8.5h16",["r",7,11,10,2.5,0.8],["r",7,15,10,2.5,0.8]]],
  ["azure-sql","Azure SQL","azure","sql database managed instance relational rdbms",["M5 6.5c0 1.7 3.1 3 7 3s7-1.3 7-3-3.1-3-7-3-7 1.3-7 3Z","M5 6.5v11c0 1.7 3.1 3 7 3s7-1.3 7-3v-11","M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"]],
  ["azure-cosmos-db","Cosmos DB","azure","nosql document global distributed database",[["c",12,12,4.8],"M3.5 15.2c1.2 2.2 5.9 1.6 10.6-1.2 4.7-2.8 7.5-6.8 6.4-9-1.2-2.2-5.9-1.6-10.6 1.2-4.7 2.8-7.5 6.8-6.4 9Z",["cf",18.5,7,1.3],["cf",5.5,17,1.2]]],
  ["azure-service-bus","Service Bus","azure","messaging queue topic broker pubsub",["M3.5 5.5h17M3.5 18.5h17",["r",6.5,8.5,11,7,1.2],"M6.5 9.5l5.5 3.5 5.5-3.5"]],
  ["azure-event-hubs","Event Hubs","azure","streaming kafka telemetry ingestion",["M4 7.5h10M4 12h12M4 16.5h10","M16 8.5L20 12l-4 3.5",["cf",14.5,7.5,1.1],["cf",14.5,16.5,1.1]]],
  ["azure-apim","API Management","azure","apim api gateway proxy ai gateway",["M6.5 13h11a3.2 3.2 0 0 0 .5-6.4 4.6 4.6 0 0 0-8.8-1A3.1 3.1 0 0 0 6.5 13Z","M12 13v3.5M7.5 17.5h9",["c",6.5,18.5,1.6],["c",12,18.5,1.6],["c",17.5,18.5,1.6]]],
  ["azure-key-vault","Key Vault","azure","secrets certificates keys kms hsm",[["c",12,12,8.5],["c",10,10,2.5],"M11.8 11.8L16.5 16.5M14.5 14.5l1.8-1.8M13 16l1.5-1.5"]],
  ["azure-entra-id","Entra ID","azure","aad identity oauth rbac auth sso",["M12 3.5L20.5 15.5 12 20.5 3.5 15.5Z","M12 3.5v17M3.5 15.5L12 12l8.5 3.5"]],
  ["azure-vnet","Virtual Network","azure","vnet subnet peering address space",["M8 7L3.5 12 8 17M16 7l4.5 5-4.5 5",["cf",9.2,12,1.3],["cf",12,12,1.3],["cf",14.8,12,1.3]]],
  ["azure-front-door","Front Door","azure","front door edge routing waf global",["M5 19.5V10a7 7 0 0 1 14 0v9.5","M3.5 19.5h17","M12 19.5V11M9.5 13.5L12 11l2.5 2.5"]],
  ["azure-monitor","Azure Monitor","azure","monitor observability metrics alerts",["M4.5 16a7.5 7.5 0 1 1 15 0","M12 16l3.5-5",["cf",12,16,1.5],"M5 19.5h4l1.5-2.5 2 4 1.5-1.5h5"]],
  ["azure-ai-search","AI Search","azure","cognitive search vector hybrid index",[["c",10.5,10.5,5.5],"M14.6 14.6L20 20","M8 9.2h5M8 12h3.5"]],
  ["azure-devops","Azure DevOps","azure","ado organization devops suite",["M5.5 15.5L3.5 13.5V9.5l5-3.5L15 11.5l5.5-2v5l-5 3.5L9 12.5l-3.5 3Z"]],
  ["azure-acr","Container Registry","azure","acr docker image registry artifacts",["M4 7.5L12 4l8 3.5v9L12 20l-8-3.5Z","M4 7.5L12 11l8-3.5M12 11v9M8 9.2v8.8M16 9.2v8.8"]],
  ["azure-data-explorer","Data Explorer","azure","adx kusto kql analytics timeseries",["M4.5 12L12 4.5 19.5 12 12 19.5Z","M8.5 12h7M12 8.5v7"]],
  ["azure-vmss","VM Scale Sets","azure","vmss autoscale compute fleet instances",[["r",3.5,4,11.5,8.5,1.5],["r",9,9.5,11.5,8.5,1.5],"M12 20.5h5.5M14.8 18v2.5"]],
  ["azure-container-instances","Container Instances","azure","aci container group serverless docker",["M6.5 14h11a3.2 3.2 0 0 0 .5-6.3 4.8 4.8 0 0 0-9.1-1A3.2 3.2 0 0 0 6.5 14Z",["r",7,14,10,6.5,1.2],"M10.3 14v6.5M13.7 14v6.5"]],
  ["azure-static-web-apps","Static Web Apps","azure","swa frontend spa jamstack hosting",[["r",3.5,4.5,17,15,2],"M3.5 8.5h17","M9.5 12.2L7 14.5l2.5 2.3M14.5 12.2l2.5 2.3-2.5 2.3M12.6 11.5l-1.2 6"]],
  ["azure-batch","Azure Batch","azure","hpc parallel jobs pool compute",[["r",3.5,4,7,6.5,1.2],["r",13.5,4,7,6.5,1.2],["r",3.5,13.5,7,6.5,1.2],["r",13.5,13.5,7,6.5,1.2],"M10.5 7.2h3M10.5 16.8h3M7 10.5v3M17 10.5v3"]],
  ["azure-ai-foundry","AI Foundry","azure","foundry studio agents models azure ai",["M4.5 19.5V8l7.5-4.5L19.5 8v11.5Z","M8.5 19.5v-6l3.5-2 3.5 2v6",["cf",12,8.2,1.3]]],
  ["azure-machine-learning","Machine Learning","azure","aml workspace pipelines models flask",["M9 3.5h6M10 3.5v5L5.2 17a2 2 0 0 0 1.7 3h10.2a2 2 0 0 0 1.7-3L14 8.5v-5","M7.5 14.5h9",["cf",10.5,17,1],["cf",14,16.8,1.1]]],
  ["azure-document-intelligence","Document Intel","azure","form recognizer ocr pdf extraction ai",["M6 3.5h8l4.5 4.5v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V5A1.5 1.5 0 0 1 6 3.5Z","M14 3.5V8h4.5","M8 12h8M8 15.5h5M16 14.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8Z"]],
  ["azure-blob-storage","Blob Storage","azure","object container unstructured blobs storage",[["r",4,4,16,16,2],"M4 8.5h16",["c",9.2,14.2,2.5],["c",15,14.2,2.5]]],
  ["azure-files","Azure Files","azure","smb nfs file share mount storage",["M3.5 7.5a2 2 0 0 1 2-2h4.2l2 2h6.8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z","M8 13h8M8 16h5"]],
  ["azure-data-lake","Data Lake (ADLS)","azure","adls gen2 lakehouse hierarchical storage",[["r",4,4.5,16,15,2],"M6.5 11.5c1.5-1.5 3.5-1.5 5 0s3.5 1.5 5 0","M6.5 15.5c1.5-1.5 3.5-1.5 5 0s3.5 1.5 5 0","M4 8h16"]],
  ["azure-managed-disks","Managed Disks","azure","ssd ultra disk block volume storage",[["c",12,12,8.2],["c",12,12,2.6],"M12 3.8v3M17.5 15.5l-3.2-2"]],
  ["azure-postgres","Azure PostgreSQL","azure","postgresql flexible server relational db",["M5 6.5c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8-3.1-2.8-7-2.8-7 1.2-7 2.8Z","M5 6.5v11c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-11","M10 17v-5.5h2.5a1.8 1.8 0 0 1 0 3.5H10"]],
  ["azure-mysql","Azure MySQL","azure","mysql flexible server relational db",["M5 6.5c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8-3.1-2.8-7-2.8-7 1.2-7 2.8Z","M5 6.5v11c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-11","M8.5 17v-5l3.5 3 3.5-3v5"]],
  ["azure-redis","Cache for Redis","azure","redis managed cache in-memory session",["M12 4L4 8l8 4 8-4Z","M4 12l8 4 8-4","M4 16l8 4 8-4",["cf",12,8,1.3]]],
  ["azure-data-factory","Data Factory","azure","adf etl elt pipeline ingestion orchestration",["M4 20V10l5.5 3.5V10l5.5 3.5V6h5v14Z","M8 16.5h2M12.5 16.5h2"]],
  ["azure-synapse","Synapse Analytics","azure","synapse warehouse spark sql analytics",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M7.5 12h9M12 7.5L16.5 12 12 16.5",["cf",7.5,12,1.4]]],
  ["azure-fabric","Microsoft Fabric","azure","fabric onelake lakehouse power bi analytics",["M5 17.5C5 13 8 10 13 9c3-.6 5-2 6-4.5-1 5.5-3.5 8.5-7.5 9.8-3 1-5 2.2-6.5 5.2Z","M9.5 19.5c2.2-2.2 5-3.2 9.5-4"]],
  ["azure-databricks","Azure Databricks","azure","databricks lakehouse spark notebooks",["M12 3.5L4.5 7.8 12 12l7.5-4.2Z","M4.5 11.8L12 16l7.5-4.2","M4.5 15.8L12 20l7.5-4.2"]],
  ["azure-stream-analytics","Stream Analytics","azure","asa realtime streaming sql event processing",["M3.5 9c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0","M3.5 15c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0","M17.5 6.8L20.5 9l-3 2.2M17.5 12.8L20.5 15l-3 2.2"]],
  ["azure-event-grid","Event Grid","azure","event routing pubsub serverless topics",[["r",4,4,16,16,2],"M4 12h16M12 4v16",["cf",8,8,1.5],["cf",16,8,1.5],["cf",8,16,1.5],["cf",16,16,1.5]]],
  ["azure-logic-apps","Logic Apps","azure","workflow automation integration connectors",[["r",9,3.5,6,4.5,1.2],["r",3.5,15.5,6,4.5,1.2],["r",14.5,15.5,6,4.5,1.2],"M12 8v3.8M6.5 15.5v-3.7h11v3.7"]],
  ["azure-signalr","SignalR Service","azure","realtime websocket push broadcast",[["cf",12,12,2],"M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7","M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13"]],
  ["azure-firewall","Azure Firewall","azure","firewall network security inspection rule",[["r",3.5,9,17,11,1.5],"M3.5 14.5h17M9 9v5.5M15 9v5.5M12 14.5V20","M12 3.5c1.8 1.8 2.5 3.3 2.5 4.8a2.5 2.5 0 0 1-5 0c0-1.5.7-3 2.5-4.8Z"]],
  ["azure-application-gateway","Application Gateway","azure","appgw l7 ingress waf reverse proxy",[["c",12,12,8.2],"M12 7v10M8.5 10.5L12 7l3.5 3.5","M7.5 14.5h9",["cf",7.5,14.5,1.2],["cf",16.5,14.5,1.2]]],
  ["azure-load-balancer","Azure Load Balancer","azure","alb l4 load balancer traffic distribution",[["c",12,12,8.2],"M6.5 12h11M14.5 9l3 3-3 3","M12 7.5l3.5 1.8M12 16.5l3.5-1.8",["cf",7.5,12,1.3]]],
  ["azure-private-link","Private Link","azure","private endpoint privatelink internal vnet",["M12 3.5l7.5 3v5.5c0 4.5-3.2 7.5-7.5 8.8-4.3-1.3-7.5-4.3-7.5-8.8V6.5Z","M9.5 12.5a2 2 0 0 1 0-3l1.2-1.2a2 2 0 0 1 2.8 0","M14.5 11.5a2 2 0 0 1 0 3l-1.2 1.2a2 2 0 0 1-2.8 0"]],
  ["azure-cdn","Azure CDN","azure","content delivery network edge cache pop",[["c",12,12,7.5],"M4.5 12h15","M12 4.5v15",["cf",12,4.5,1.4],["cf",19.5,12,1.4],["cf",4.5,12,1.4]]],
  ["azure-dns","Azure DNS","azure","dns zone domain resolution records",[["c",12,12,7.8],"M5 9.5h14M5 14.5h14","M12 4.2c2 2.4 2.8 5 2.8 7.8s-.8 5.4-2.8 7.8","M12 4.2c-2 2.4-2.8 5-2.8 7.8s.8 5.4 2.8 7.8"]],
  ["azure-nat-gateway","NAT Gateway","azure","outbound egress static ip nat network",[["r",4,4.5,16,15,2],"M7.5 9h5.5M7.5 15h5.5M13 12h4.5M15 9.5l2.5 2.5-2.5 2.5","M13 9v6"]],
  ["azure-bastion","Azure Bastion","azure","rdp ssh jumpbox secure access",["M5 20V9h3v2.5h2.5V9h3v2.5H16V9h3v11Z","M10 20v-4.5a2 2 0 0 1 4 0V20","M5 9V5.5h3V7h2.5V5.5h3V7H16V5.5h3V9"]],
  ["azure-expressroute","ExpressRoute","azure","hybrid dedicated circuit onprem fiber",[["c",5.5,12,2.2],["c",18.5,6.5,2.2],["c",18.5,17.5,2.2],"M7.6 11l8.8-3.6M7.6 13l8.8 3.6"]],
  ["azure-vpn-gateway","VPN Gateway","azure","ipsec tunnel site-to-site hybrid network",["M4.5 14.5v-3a7.5 7.5 0 0 1 15 0v3",["r",7.5,13.5,9,6.5,1.5],["cf",12,16.8,1.3]]],
  ["azure-managed-identity","Managed Identity","azure","msi workload identity federated oidc",[["r",3.5,5,17,14,2],["c",9,10.5,2],"M6.2 15.8a3.2 3.2 0 0 1 5.6 0","M14 10h4M14 13.5h3"]],
  ["azure-defender","Defender for Cloud","azure","security posture cspm threat protection",["M12 3.5l7.5 3V12c0 4.8-3.2 7.8-7.5 9-4.3-1.2-7.5-4.2-7.5-9V6.5Z","M12 7.5l3.5 2v3c0 2.2-1.5 3.8-3.5 4.5-2-.7-3.5-2.3-3.5-4.5v-3Z"]],
  ["azure-sentinel","Microsoft Sentinel","azure","siem soar security analytics soc",[["c",12,12,8],["c",12,12,4.2],"M12 12l5.8-5.5",["cf",12,12,1.4]]],
  ["azure-app-insights","App Insights","azure","application insights apm telemetry traces",["M9 14.5c-1.5-1.2-2.5-3-2.5-5a5.5 5.5 0 1 1 11 0c0 2-1 3.8-2.5 5V17H9Z","M9.5 20h5M12 9.5v4.5M10 11.5h4"]],
  ["azure-log-analytics","Log Analytics","azure","workspace kql logs query diagnostics",[["r",4,4.5,11.5,11.5,1.5],"M7 13v-2.5M9.8 13V8M12.5 13v-4",["c",16.5,16.5,3],"M18.7 18.7L20.8 20.8"]],
  ["azure-pipelines","Azure Pipelines","azure","ci cd build release yaml deploy",["M15 4.5c2.5 0 4.5 2 4.5 4.5 0 3.5-4 6.5-7 8.5l-3.5-3.5c2-3 5-7 8.5-7","M9 14l-3.5 1.5L7 19l3.5-1.5",["cf",14.5,9.5,1.3]]],
  ["azure-boards","Azure Boards","azure","work items kanban sprint epics stories",[["r",3.5,4.5,17,15,2],"M9.2 4.5v15M14.8 4.5v15","M5.5 8.5h1.8M5.5 12h1.8M11 8.5h2M11 12h2M16.5 8.5h2"]],
  ["azure-repos","Azure Repos","azure","git source pull requests branches",[["c",7.5,6.5,2],["c",7.5,17.5,2],["c",16.5,12,2],"M7.5 8.5v7M9.5 12h5"]],
  ["azure-bicep","Azure Bicep","azure","iac arm template infrastructure code",["M6 17.5C6 13 8.5 10 12.5 10c2.2 0 4 1.2 5 3 1.5-2.5 1-5.5-1.5-7-2.2-1.2-5-.8-6.5 1","M6 17.5h11.5a2 2 0 0 0 0-4H11"]],
  ["azure-app-config","App Configuration","azure","feature flags settings key-value config",[["r",4,4.5,16,15,2],"M7.5 9.5h9M7.5 14.5h9",["cf",10,9.5,1.6],["cf",14.5,14.5,1.6]]],
  ["azure-backup","Azure Backup","azure","recovery vault snapshot disaster recovery dr",["M6.5 17.5h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 8.2 3.8 3.8 0 0 0 6.5 17.5Z","M12 10.5v5.5M9.5 13.5L12 16l2.5-2.5"]],
  ["azure-policy","Azure Policy","azure","governance compliance guardrails audit",["M12 3.5l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9v-5Z","M8.5 10h7M8.5 13.5h5M8.5 17h3"]],
  ["azure-queue-storage","Queue Storage","azure","azure storage queue async message buffer",[["r",3.5,5,17,14,2],"M3.5 9h17",["r",6,11.5,3,5,0.5],["r",10.5,11.5,3,5,0.5],["r",15,11.5,3,5,0.5]]],
  ["azure-table-storage","Table Storage","azure","azure storage table nosql key value entity",[["r",3.5,4.5,17,15,2],"M3.5 9.2h17M3.5 14.2h17M10 9.2v10.3"]],
  ["azure-purview","Microsoft Purview","azure","data governance catalog lineage compliance",[["c",8.5,12,4.5],["c",15.5,12,4.5],["cf",8.5,12,1.3],["cf",15.5,12,1.3]]],
  ["azure-notification-hubs","Notification Hubs","azure","push notifications mobile broadcast alerts",["M5 6h14a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 17.5h-4.5L12 20.5l-2.5-3H5A1.5 1.5 0 0 1 3.5 16V7.5A1.5 1.5 0 0 1 5 6Z","M12 9.2v3.2",["cf",12,14.6,0.9]]],
  // Google Cloud (GCP)
  ["gcp-cloud","Google Cloud","gcp","gcp google project region cloud",["M7 18.5h10.5a4 4 0 0 0 .6-7.9A5.5 5.5 0 0 0 7.8 9.2 3.8 3.8 0 0 0 7 18.5Z",["c",12,13.5,2.3]]],
  ["gcp-vertex-ai","Vertex AI","gcp","ml platform models endpoints training genai",["M12 4L4.5 17.5h15L12 4Z","M12 4v8.5M12 12.5L4.5 17.5M12 12.5l7.5 5",["cf",12,4,1.7],["cf",4.5,17.5,1.4],["cf",19.5,17.5,1.4]]],
  ["gcp-gemini","Gemini","gcp","google ai llm multimodal flash pro",["M11 3C11.5 8 14 10.5 19 11c-5 .5-7.5 3-8 8-.5-5-3-7.5-8-8 5-.5 7.5-3 8-8Z","M18.5 3.5c.2 1.4 1 2.2 2.4 2.4-1.4.2-2.2 1-2.4 2.4-.2-1.4-1-2.2-2.4-2.4 1.4-.2 2.2-1 2.4-2.4Z"]],
  ["gcp-gke","GKE","gcp","google kubernetes engine k8s autopilot cluster",["M12 3l8 4.5v9L12 21l-8-4.5v-9Z","M12 8.2l3.8 2.2v4.4L12 17l-3.8-2.2v-4.4Z","M12 12.6l3.8-2.2M12 12.6l-3.8-2.2M12 12.6V17"]],
  ["gcp-cloud-run","Cloud Run","gcp","serverless containers http jobs",["M7 4.5l11.5 7.5L7 19.5l3.2-7.5Z","M4 8.5L7.5 12 4 15.5"]],
  ["gcp-cloud-functions","Cloud Functions","gcp","serverless faas trigger",["M7.5 7L3.5 12l4 5M16.5 7l4 5-4 5","M13.5 7.5l-3 9",["cf",12,5,1.1]]],
  ["gcp-compute-engine","Compute Engine","gcp","gce vm instance cpu server",[["r",6.5,6.5,11,11,1.5],["r",9.8,9.8,4.4,4.4,0.5],"M9 3.5v3M12 3.5v3M15 3.5v3M9 17.5v3M12 17.5v3M15 17.5v3M3.5 9h3M3.5 12h3M3.5 15h3M17.5 9h3M17.5 12h3M17.5 15h3"]],
  ["gcp-cloud-storage","Cloud Storage","gcp","gcs bucket object storage files",[["r",4,5,16,6,1.5],["r",4,13,16,6,1.5],"M7.5 8h6M7.5 16h6",["cf",16.8,8,1.3],["cf",16.8,16,1.3]]],
  ["gcp-bigquery","BigQuery","gcp","bq data warehouse sql analytics bi",[["c",10.5,10.5,6],"M15 15l5 5","M8 13v-2.5M10.5 13V8M13 13v-3.5"]],
  ["gcp-cloud-sql","Cloud SQL","gcp","postgres mysql sqlserver database",["M5 6.5l7-2.5 7 2.5v3L12 12 5 9.5Z","M5 12.2l7 2.5 7-2.5","M5 15.8l7 2.5 7-2.5"]],
  ["gcp-spanner","Cloud Spanner","gcp","global sql distributed database",[["c",12,12,8],["cf",12,7.5,1.6],["cf",8.2,14.8,1.6],["cf",15.8,14.8,1.6],"M12 7.5L8.2 14.8h7.6Z"]],
  ["gcp-bigtable","Bigtable","gcp","nosql wide column timeseries hbase",[["r",4,5,16,14,1.8],"M4 9.5h16M4 14.5h16M9.5 5v14M14.5 5v14"]],
  ["gcp-firestore","Firestore","gcp","datastore nosql document realtime",["M5 8.5L12 4.5l7 4-7 4Z","M5 13l7 4 7-4","M8 17.5l4 2.3 4-2.3"]],
  ["gcp-pubsub","Pub/Sub","gcp","messaging events broker topics subscriptions",[["c",12,12,2.5],["c",12,4.5,1.6],["c",5.5,16.5,1.6],["c",18.5,16.5,1.6],"M12 9.5V6.1M9.8 13.3L6.9 15.5M14.2 13.3l2.9 2.2"]],
  ["gcp-dataflow","Dataflow","gcp","apache beam streaming etl batch pipeline",[["c",5,12,2],["c",12,6,2],["c",12,18,2],["c",19,12,2],"M6.8 10.7L10.3 7.4M6.8 13.3l3.5 3.3M13.7 7.4l3.5 3.3M13.7 16.6l3.5-3.3"]],
  ["gcp-dataproc","Dataproc","gcp","spark hadoop cluster big data",["M12 4v6M9 7h6M9.9 4.9l4.2 4.2M14.1 4.9L9.9 9.1","M5 14h14M5 17.5h14M8.5 14v3.5M15.5 14v3.5"]],
  ["gcp-composer","Cloud Composer","gcp","airflow dag orchestration pipeline msaa",[["r",4,4.5,5.5,4.5,1],["r",14.5,4.5,5.5,4.5,1],["r",9.2,15,5.6,4.5,1],"M9.5 6.8h5M6.8 9v3.2h5.2v2.8M17.2 9v3.2H12"]],
  ["gcp-vpc","VPC Network","gcp","network subnet peering routing",[["r",4.5,4.5,4.5,4.5,1],["r",15,4.5,4.5,4.5,1],["r",4.5,15,4.5,4.5,1],["r",15,15,4.5,4.5,1],"M9 6.8h6M9 17.2h6M6.8 9v6M17.2 9v6"]],
  ["gcp-cloud-armor","Cloud Armor","gcp","waf ddos security policy edge",["M12 3.5l7.5 2.8V12c0 4.5-3.2 7.5-7.5 8.8C7.7 19.5 4.5 16.5 4.5 12V6.3Z",["r",9.5,11.2,5,4.2,1],"M10.5 11.2V9.8a1.5 1.5 0 0 1 3 0v1.4"]],
  ["gcp-api-gateway","GCP API Gateway","gcp","api gateway endpoints proxy",["M5.5 5v14M18.5 5v14M8.5 10h7m-2-2 2 2-2 2M15.5 14h-7m2-2-2 2 2 2"]],
  ["gcp-secret-manager","GCP Secret Manager","gcp","secret manager secrets credentials vault",["M12 3l8 4.5v9L12 21l-8-4.5v-9Z",["c",12,10.5,2],"M12 12.5v3.5"]],
  ["gcp-cloud-logging","Cloud Logging","gcp","stackdriver logs log explorer audit",[["r",4,4.5,16,15,2],"M7 9h6M7 12.5h4","M7 16h2.5l1.5-2.5 2 4 1.5-1.5H17"]],
  ["gcp-app-engine","App Engine","gcp","gae paas managed web app hosting",[["c",12,12,4.2],"M3.5 12h4.3M16.2 12h4.3M12 3.5v4.3M12 16.2v4.3","M5.5 8.5l2.5 1.5M18.5 8.5L16 10M5.5 15.5L8 14M18.5 15.5L16 14"]],
  ["gcp-batch","Cloud Batch","gcp","batch jobs parallel compute queue",[["r",4,4.5,16,4.2,1],["r",4,10.5,16,4.2,1],["r",4,16.5,16,4.2,1],["cf",7.2,6.6,1],["cf",7.2,12.6,1],["cf",7.2,18.6,1]]],
  ["gcp-tpu","Cloud TPU","gcp","tensor processing unit ai accelerator pod",[["r",6,6,12,12,2],"M9.5 10h5M12 10v5","M9 3.5V6M15 3.5V6M9 18v2.5M15 18v2.5M3.5 9H6M3.5 15H6M18 9h2.5M18 15h2.5"]],
  ["gcp-artifact-registry","Artifact Registry","gcp","container docker npm python packages registry",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M8.5 10l3.5-2 3.5 2v4L12 16l-3.5-2Z","M12 8v4m0 0l3.5-2M12 12L8.5 10"]],
  ["gcp-cloud-build","Cloud Build","gcp","ci cd build trigger docker pipeline",["M12 3.5l7.5 4.3v8.4L12 20.5 4.5 16.2V7.8Z","M8.5 14.5l3.5-5.5 3.5 5.5","M9.8 12.5h4.4"]],
  ["gcp-cloud-deploy","Cloud Deploy","gcp","cd delivery pipeline rollout canary",[["c",5.5,12,2.2],["c",12,12,2.2],["c",18.5,12,2.2],"M7.7 12h2.1M14.2 12h2.1","M12 5.5v4.3M9.8 7.5L12 5.3l2.2 2.2"]],
  ["gcp-filestore","Filestore","gcp","nfs managed file storage share",["M4 6.5h6l2 2h8v10.5H4Z","M7.5 12.5h9M7.5 15.8h6",["cf",16.5,15.8,1.1]]],
  ["gcp-persistent-disk","Persistent Disk","gcp","pd block storage hyperdisk volume",[["r",4.5,5,15,14,2.2],["c",12,11.2,3.8],["cf",12,11.2,1.2],"M7.5 16.5h9"]],
  ["gcp-alloydb","AlloyDB","gcp","postgresql enterprise database high throughput",[["c",9.5,12,5.2],["c",14.5,12,5.2],["cf",12,12,1.5]]],
  ["gcp-memorystore","Memorystore","gcp","redis valkey memcached managed cache",[["r",4.5,7,15,10,1.5],"M8.5 7v10M12 7v10M15.5 7v10","M7 4v3M10.5 4v3M14 4v3M17 4v3M7 17v3M10.5 17v3M14 17v3M17 17v3"]],
  ["gcp-dataform","Dataform","gcp","sqlx elt bigquery transformation dag",["M12 4L19.5 12 12 20 4.5 12Z","M8.5 12L12 8.5l3.5 3.5-3.5 3.5Z",["cf",12,12,1.2]]],
  ["gcp-dataplex","Dataplex","gcp","data fabric governance catalog lakehouse",[["c",7.5,8,2.2],["c",16.5,8,2.2],["c",7.5,16,2.2],["c",16.5,16,2.2],"M9.7 8h4.6M9.7 16h4.6M7.5 10.2v3.6M16.5 10.2v3.6M9.2 9.6l5.6 4.8M14.8 9.6l-5.6 4.8"]],
  ["gcp-datastream","Datastream","gcp","cdc change data capture replication stream",["M4 7.5h11.5a3 3 0 0 1 0 6H8.5a3 3 0 0 0 0 6H20","M17.5 17L20 19.5 17.5 22",["cf",4.5,7.5,1.4]]],
  ["gcp-looker","Looker","gcp","bi dashboards analytics reporting semantic",[["c",13.5,14.5,5],["c",9.5,8.5,3],["c",14.5,5.2,1.8]]],
  ["gcp-eventarc","Eventarc","gcp","events trigger cloud events routing",["M4.5 17.5A9.5 9.5 0 0 1 19.5 17.5","M7.8 17.5a5.5 5.5 0 0 1 8.4 0",["cf",12,8,1.6],["cf",5,17.5,1.4],["cf",19,17.5,1.4]]],
  ["gcp-workflows","Workflows","gcp","orchestration serverless steps yaml state",[["r",4.5,4,15,3.8,1],["r",4.5,10.2,15,3.8,1],["r",4.5,16.4,15,3.8,1],"M12 7.8v2.4M12 14v2.4"]],
  ["gcp-cloud-tasks","Cloud Tasks","gcp","async task queue http dispatch worker",[["r",4,4.5,16,15,2],"M7.5 9.5l1.5 1.5 2.5-2.5M13.5 9.8h3.5","M7.5 14.5l1.5 1.5 2.5-2.5M13.5 14.8h3.5"]],
  ["gcp-cloud-scheduler","Cloud Scheduler","gcp","cron timer periodic trigger job",[["c",12,12.5,7.2],"M12 8.5V12.5l3 2","M9 3.5h6M12 3.5v1.8"]],
  ["gcp-apigee","Apigee","gcp","api management portal monetization proxy",["M4.5 12L8.5 5.5h7l4 6.5-4 6.5h-7Z","M9.5 9.5L14.5 12l-5 2.5Z"]],
  ["gcp-load-balancing","Load Balancing","gcp","glb alb nlb ingress traffic balancer",[["r",9,3.5,6,4,1],["r",3.5,16.5,4.5,4,1],["r",9.8,16.5,4.5,4,1],["r",16,16.5,4.5,4,1],"M12 7.5v9M5.8 16.5V12h12.5v4.5"]],
  ["gcp-cloud-cdn","Cloud CDN","gcp","edge caching media delivery global",[["c",12,12,4.5],"M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4","M10 5.5L12 3.5l2 2M10 18.5l2 2 2-2M5.5 10L3.5 12l2 2M18.5 10l2 2-2 2"]],
  ["gcp-cloud-dns","Cloud DNS","gcp","domain name system dns zones records",[["r",8.5,3.5,7,4,1],["r",4,10.5,16,3.8,1],["r",4,17,16,3.5,1],"M12 7.5v3M12 14.3V17"]],
  ["gcp-cloud-nat","Cloud NAT","gcp","nat outbound egress gateway network",[["c",12,12,8],"M7.5 12h9M13.5 9l3 3-3 3","M7.5 8.5v7"]],
  ["gcp-cloud-interconnect","Cloud Interconnect","gcp","dedicated partner hybrid connectivity fiber",[["r",3.5,8.5,5,7,1.2],["r",15.5,8.5,5,7,1.2],"M8.5 10.5h7M8.5 13.5h7",["cf",12,10.5,1.1],["cf",12,13.5,1.1]]],
  ["gcp-cloud-vpn","Cloud VPN","gcp","ha vpn ipsec tunnel encrypted",["M4 12a8 8 0 0 1 16 0","M7.5 12a4.5 4.5 0 0 1 9 0",["r",8.5,13.5,7,6,1.4],"M12 15.8v1.6"]],
  ["gcp-private-service-connect","Private Service Connect","gcp","psc private endpoint vpc peering",[["c",6.5,12,3],["c",17.5,12,3],"M9.5 12h5","M12 6.5v11",["cf",12,6.5,1.2],["cf",12,17.5,1.2]]],
  ["gcp-iam","Cloud IAM","gcp","identity access management roles service account",["M12 3.5l7.5 3.2V12c0 4.5-3.2 7.5-7.5 8.8-4.3-1.3-7.5-4.3-7.5-8.8V6.7Z",["c",12,10.2,2.2],"M8.5 16a3.8 3.8 0 0 1 7 0"]],
  ["gcp-cloud-kms","Cloud KMS","gcp","key management encryption cmek hsm",[["c",8.5,12,3.8],"M12.3 12h8M17 12v3M19.5 12v2.5",["cf",8.5,12,1.1]]],
  ["gcp-identity-platform","Identity Platform","gcp","auth sso oidc firebase auth login",[["r",4,4,16,16,3],["c",12,10,2.6],"M7.5 17.2a4.8 4.8 0 0 1 9 0"]],
  ["gcp-cloud-monitoring","Cloud Monitoring","gcp","metrics dashboards alerts slo uptime",[["r",3.5,4.5,17,15,2],"M6.5 15.5l3.2-4.2 3 2.7 4.8-6",["cf",17.5,8,1.3]]],
  ["gcp-cloud-trace","Cloud Trace","gcp","distributed tracing latency spans apm",["M4.5 6.5h15M7 11h10.5M9.5 15.5h8M13 19.5h6.5",["cf",4.5,6.5,1.2],["cf",7,11,1.2],["cf",9.5,15.5,1.2]]],
  ["gcp-error-reporting","Error Reporting","gcp","exceptions crashes alerts bugs",["M12 4L3.8 19h16.4Z","M12 9.5v4.5",["cf",12,16.5,1.1]]],
  ["gcp-firebase","Firebase","gcp","mobile web realtime hosting auth push",["M6.5 17.5L9 4.5l4.2 7.2 3.3-3.2 2 9-6.5 3.5Z","M6.5 17.5l6.7-5.8"],"amber"],
  // Amazon Web Services (AWS)
  ["aws-cloud","AWS Cloud","aws","amazon web services account region cloud",["M6.5 15.5h11a3.6 3.6 0 0 0 .6-7.1A5 5 0 0 0 8.2 7.2a3.5 3.5 0 0 0-1.7 8.3Z","M5.5 18.5c4 2.2 9 2.2 13 0","M16.5 17.5l2.5 1-1.5 2.2"]],
  ["aws-ec2","AWS EC2","aws","elastic compute cloud vm instance server",[["r",6.5,6.5,11,11,1.5],"M9 3.5v3M15 3.5v3M9 17.5v3M15 17.5v3M3.5 9h3M3.5 15h3M17.5 9h3M17.5 15h3",["r",9.5,9.5,5,5,0.8]]],
  ["aws-lambda","AWS Lambda","aws","serverless function faas event trigger",["M7 4.5h3.2L17 19.5h2.5","M11.6 11.2L6.5 19.5","M4.5 19.5h3.5"]],
  ["aws-ecs","AWS ECS","aws","elastic container service docker tasks cluster",["M12 3.5L19.5 7.5v9L12 20.5 4.5 16.5v-9Z",["r",8.2,8.8,7.6,6.4,1],"M10.8 8.8v6.4M13.2 8.8v6.4"]],
  ["aws-eks","AWS EKS","aws","elastic kubernetes service k8s pods cluster",["M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7Z",["c",12,12,3.2],"M12 5.5v3.3M12 15.2v3.3M6.5 8.8l2.8 1.6M14.7 13.6l2.8 1.6M17.5 8.8l-2.8 1.6M9.3 13.6l-2.8 1.6"]],
  ["aws-fargate","AWS Fargate","aws","serverless containers ecs eks compute",["M12 3.5L18.5 7v5.5L12 16 5.5 12.5V7Z","M5.5 7L12 10.5 18.5 7M12 10.5V16","M4.5 19.5h15","M8.5 16.5l-1.5 3M15.5 16.5l1.5 3"]],
  ["aws-ecr","AWS ECR","aws","elastic container registry docker images",[["r",4,4.5,16,15,2],"M4 9h16",["r",7,11.5,4.2,5.2,0.8],["r",12.8,11.5,4.2,5.2,0.8]]],
  ["aws-batch","AWS Batch","aws","batch jobs queue compute parallel",[["r",3.5,4.5,6.5,6.5,1.2],["r",14,4.5,6.5,6.5,1.2],["r",8.8,13.5,6.5,6.5,1.2],"M10 7.8h4M6.8 11v5.8h2M17.2 11v5.8h-2"]],
  ["aws-app-runner","App Runner","aws","managed web service containers deploy",["M5 17.5L13 6l6 11.5H5Z","M10.5 17.5l2.5-4.5 2.5 4.5","M3.5 10h4M4.5 13h3"]],
  ["aws-lightsail","AWS Lightsail","aws","vps simple hosting sail server",["M12 4v12.5","M12 4.5l6.5 9.5H12Z","M12 7.5L6.5 14H12Z","M4.5 18.5c2.5 1.5 12.5 1.5 15 0"]],
  ["aws-bedrock","AWS Bedrock","aws","foundation models genai claude titan agents",["M5 16.5L12 20l7-3.5V9.5L12 6 5 9.5Z","M5 12.8L12 16.3l7-3.5","M12 3l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z"]],
  ["aws-sagemaker","SageMaker","aws","ml training endpoints notebooks studio",["M12 4v16","M12 5.5C8.5 5.5 6 7.8 6 10.5c0 1.4.6 2.5 1.5 3.3-.6.7-1 1.6-1 2.7 0 1.9 1.6 3.2 3.5 3.2H12","M12 7.5h4.5M12 12h6M12 16.5h4.5",["cf",16.5,7.5,1.3],["cf",18,12,1.3],["cf",16.5,16.5,1.3]]],
  ["aws-s3","AWS S3","aws","simple storage service bucket object files",["M5.5 7.5c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5S15.6 5 12 5 5.5 6.1 5.5 7.5Z","M5.5 7.5L7.2 18c.3 1.2 2.2 2 4.8 2s4.5-.8 4.8-2l1.7-10.5","M7.5 6C7.8 3.6 9.6 2.8 12 2.8s4.2.8 4.5 3.2"]],
  ["aws-ebs","AWS EBS","aws","elastic block store volume ssd disk",["M5.5 7L12 4l6.5 3v10L12 20l-6.5-3Z","M5.5 7L12 10l6.5-3","M12 10v10","M5.5 12L12 15l6.5-3"]],
  ["aws-efs","AWS EFS","aws","elastic file system nfs shared mount",["M4 6.5h5.5l2 2H20v10.5H4Z",["c",9.5,14,1.8],["c",15,14,1.8],"M11.3 14h1.9"]],
  ["aws-glacier","S3 Glacier","aws","cold archive storage vault backup",["M12 3.5v17M4.5 7.8l15 8.4M19.5 7.8l-15 8.4","M9.8 5.2L12 7l2.2-1.8M9.8 18.8L12 17l2.2 1.8"]],
  ["aws-rds","AWS RDS","aws","relational database postgres mysql oracle sql",["M6 7c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5S15.3 4.5 12 4.5 6 5.6 6 7Z","M6 7v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V7","M4 10.5l-1.5 1.5L4 13.5M20 10.5l1.5 1.5-1.5 1.5"]],
  ["aws-aurora","AWS Aurora","aws","aurora serverless postgres mysql distributed sql",["M5.5 7c0 1.5 2.9 2.6 6.5 2.6s6.5-1.1 6.5-2.6S15.6 4.4 12 4.4 5.5 5.5 5.5 7Z","M5.5 7v10c0 1.5 2.9 2.6 6.5 2.6s6.5-1.1 6.5-2.6V7","M8.5 14c1.2-1.5 2.3-1.5 3.5 0s2.3 1.5 3.5 0"]],
  ["aws-dynamodb","DynamoDB","aws","nosql key-value document serverless database",["M5.5 6.8c0 1.4 2.9 2.4 6.5 2.4s6.5-1 6.5-2.4S15.6 4.4 12 4.4 5.5 5.4 5.5 6.8Z","M5.5 6.8v10.4c0 1.4 2.9 2.4 6.5 2.4s6.5-1 6.5-2.4V6.8","M13 10.2l-3.2 4.2h2.7l-.8 3.6 3.3-4.4h-2.7Z"]],
  ["aws-elasticache","ElastiCache","aws","redis valkey memcached in-memory cache",[["r",4.5,4.5,15,15,2.5],"M13 7.5L8.5 13h3.5l-1 4 4.5-5.5H12Z"]],
  ["aws-redshift","AWS Redshift","aws","data warehouse olap analytics sql column",["M5.5 6.5L12 3.8l6.5 2.7v11L12 20.2l-6.5-2.7Z","M9.5 4.9v14.2M14.5 4.9v14.2"]],
  ["aws-neptune","AWS Neptune","aws","graph database gremlin sparql cypher",["M12 4v16M12 4l-2 2.5M12 4l2 2.5","M6.5 7.5v3.5a5.5 5.5 0 0 0 11 0V7.5","M6.5 7.5L5 9.5M17.5 7.5L19 9.5"]],
  ["aws-documentdb","DocumentDB","aws","mongodb compatible json document database",["M6.5 4h7.5l4 4v12H6.5Z","M14 4v4h4","M10 11.5c-1 0-1 .8-1 1.8s-.6 1.2-1 1.2c.4 0 1 .4 1 1.2s0 1.8 1 1.8","M14.5 11.5c1 0 1 .8 1 1.8s.6 1.2 1 1.2c-.4 0-1 .4-1 1.2s0 1.8-1 1.8"]],
  ["aws-timestream","Timestream","aws","time series telemetry iot metrics database",[["c",12,12,8],"M12 7v5l3.5 2","M6.5 15.5l2.5-2 2 1.5 3.5-3.5"]],
  ["aws-athena","AWS Athena","aws","serverless sql query s3 presto trino",["M5.5 17.5L12 4.5l6.5 13","M7.8 13.5h8.4","M4.5 19.5h15",["cf",12,10,1.3]]],
  ["aws-glue","AWS Glue","aws","etl catalog crawler spark data integration",["M6.5 16.5L14 9l2.5 2.5L9 19l-3.5 1Z","M14 9l2-2a2.2 2.2 0 0 1 3 3l-2 2",["cf",7.5,6.5,1.4],["cf",17.5,17.5,1.4]]],
  ["aws-emr","AWS EMR","aws","elastic mapreduce spark hadoop hive big data",[["c",12,6,2.2],["c",5.5,17,2.2],["c",12,17,2.2],["c",18.5,17,2.2],"M12 8.2v6.6M10.5 7.8L6.8 15M13.5 7.8l3.7 7.2"]],
  ["aws-kinesis","AWS Kinesis","aws","streaming realtime firehose data streams",["M3.5 6.5c4.5 0 6.5 2.5 10.5 2.5h6.5","M3.5 12h17","M3.5 17.5c4.5 0 6.5-2.5 10.5-2.5h6.5","M18 9.5L20.5 12 18 14.5"]],
  ["aws-msk","AWS MSK","aws","managed streaming kafka brokers topics",[["c",8,12,2.6],["c",17,6.5,2],["c",17,12,2],["c",17,17.5,2],"M10.4 10.7l4.8-3.1M10.6 12H15M10.4 13.3l4.8 3.1"]],
  ["aws-opensearch","AWS OpenSearch","aws","search analytics logs vector elasticsearch",[["c",10.5,10.5,5.8],"M15 15l5 5","M7.5 10.5a3 3 0 0 1 6 0"]],
  ["aws-sqs","AWS SQS","aws","simple queue service fifo dead letter message",["M4 5.5h16M4 18.5h16",["r",5,8.8,3.8,6.4,0.8],["r",10.1,8.8,3.8,6.4,0.8],["r",15.2,8.8,3.8,6.4,0.8]]],
  ["aws-sns","AWS SNS","aws","simple notification service pubsub topic fanout",[["c",6.5,12,2.5],"M9 10.8l8.5-4.8M9 12h8.5M9 13.2l8.5 4.8",["cf",18.5,6,1.6],["cf",18.5,12,1.6],["cf",18.5,18,1.6]]],
  ["aws-eventbridge","EventBridge","aws","event bus rules scheduler serverless routing",["M4 16.5h16","M6 16.5a6 6 0 0 1 12 0","M8.5 16.5v-3.5M12 16.5v-6M15.5 16.5v-3.5",["cf",12,7,1.5]]],
  ["aws-step-functions","Step Functions","aws","state machine workflow orchestration asl",[["r",9,3.5,6,3.8,1],["r",3.5,10.2,6,3.8,1],["r",14.5,10.2,6,3.8,1],["r",9,16.8,6,3.8,1],"M12 7.3v2.9M6.5 10.2V8.8h11v1.4M6.5 14v1.4h11V14M12 15.4v1.4"]],
  ["aws-api-gateway","AWS API Gateway","aws","api gateway rest http websocket proxy stage",["M7.5 6L3.5 12l4 6M16.5 6l4 6-4 6","M10.5 8.5v7M13.5 8.5v7M10.5 12h3"]],
  ["aws-appsync","AWS AppSync","aws","graphql realtime subscriptions api",["M18.5 9a7 7 0 0 0-12.5-1M5.5 15a7 7 0 0 0 12.5 1","M18.5 5.5V9H15M5.5 18.5V15H9",["cf",12,12,1.8]]],
  ["aws-vpc","AWS VPC","aws","virtual private cloud subnet igw nat",["M6.5 18h11a3.8 3.8 0 0 0 .7-7.5A5.2 5.2 0 0 0 8 9.1 3.6 3.6 0 0 0 6.5 18Z",["r",9.5,12.2,5,4,0.8],"M10.7 12.2v-1.2a1.3 1.3 0 0 1 2.6 0v1.2"]],
  ["aws-elb","AWS ELB / ALB","aws","elastic load balancing alb nlb ingress",[["c",5.5,12,2.2],["r",15.5,4.5,4.5,3.8,0.9],["r",15.5,10.1,4.5,3.8,0.9],["r",15.5,15.7,4.5,3.8,0.9],"M7.7 12h7.8M11 12L15.5 6.4M11 12l4.5 5.6"]],
  ["aws-cloudfront","CloudFront","aws","cdn edge cache distribution global",[["c",12,12,8],["c",12,12,3.5],"M12 4v4.5M12 15.5V20M4 12h4.5M15.5 12H20"]],
  ["aws-route53","Route 53","aws","dns domain routing hosted zone failover",["M12 3.5l7.5 3.5v5.5c0 4.2-3.2 7-7.5 8.5-4.3-1.5-7.5-4.3-7.5-8.5V7Z","M8.5 11h7M12 8v7.5",["cf",8.5,11,1.1],["cf",15.5,11,1.1]]],
  ["aws-transit-gateway","Transit Gateway","aws","tgw hub spoke network routing vpc",[["c",12,12,3.2],["c",5.5,5.5,1.8],["c",18.5,5.5,1.8],["c",5.5,18.5,1.8],["c",18.5,18.5,1.8],"M9.7 9.7L6.8 6.8M14.3 9.7l2.9-2.9M9.7 14.3l-2.9 2.9M14.3 14.3l2.9 2.9"]],
  ["aws-privatelink","AWS PrivateLink","aws","vpc endpoint private connectivity interface",[["r",3.5,7,6.5,10,1.5],["r",14,7,6.5,10,1.5],"M10 10.5h4M10 13.5h4",["cf",6.8,12,1.3],["cf",17.2,12,1.3]]],
  ["aws-direct-connect","Direct Connect","aws","dx dedicated hybrid onprem fiber link",["M4 8h16M4 16h16","M12 8v8M9.5 10.5L12 8l2.5 2.5M9.5 13.5L12 16l2.5-2.5"]],
  ["aws-waf","AWS WAF","aws","web application firewall rules shield filter",["M12 3.5l7.5 3V12c0 4.5-3.2 7.5-7.5 8.8-4.3-1.3-7.5-4.3-7.5-8.8V6.5Z","M7.5 10.5h9M7.5 14h9M10.5 7v11M13.5 7v11"]],
  ["aws-iam","AWS IAM","aws","identity access management role policy sts",[["r",4,4.5,16,15,2],["c",9.5,10.5,2.2],"M6.5 16.5a3.5 3.5 0 0 1 6 0","M15 9v6M15 11.5h2.5M15 14h2"]],
  ["aws-cognito","AWS Cognito","aws","user pools auth oauth oidc identity",[["c",12,8.2,3.2],"M6 18.5a6 6 0 0 1 12 0",["c",18,8.5,2],["c",6,8.5,2]]],
  ["aws-kms","AWS KMS","aws","key management service encryption cmk hsm",[["r",4,4,16,16,2.2],["c",9.5,12,2.4],"M11.9 12H17M15 12v2.2M17 12v1.8"]],
  ["aws-secrets-manager","AWS Secrets Manager","aws","secrets manager rotation credentials vault",[["r",5.5,10,13,10,2],"M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10","M12 13.5v3M10.5 15h3"]],
  ["aws-guardduty","GuardDuty","aws","threat detection security monitoring",["M12 3.5l7.5 3V12c0 4.5-3.2 7.5-7.5 8.8-4.3-1.3-7.5-4.3-7.5-8.8V6.5Z","M7.8 12s1.8-2.6 4.2-2.6 4.2 2.6 4.2 2.6-1.8 2.6-4.2 2.6S7.8 12 7.8 12Z",["cf",12,12,1.1]]],
  ["aws-cloudwatch","CloudWatch","aws","metrics logs alarms dashboards observability",["M4 12s3-5.5 8-5.5S20 12 20 12s-3 5.5-8 5.5S4 12 4 12Z",["c",12,12,2.8],"M9.5 19.5h5M12 17.5v2"]],
  ["aws-xray","AWS X-Ray","aws","distributed tracing service map spans",[["c",12,12,8],"M8 8l8 8M16 8l-8 8",["cf",12,12,2]]],
  ["aws-cloudtrail","CloudTrail","aws","audit log governance api activity trail",["M5 18.5c3-2 4.5-6 7-6s4 4 7 6",["cf",7.5,8.5,1.5],["cf",12,6,1.5],["cf",16.5,8.5,1.5],"M7.5 8.5L12 6l4.5 2.5"]],
  ["aws-cloudformation","CloudFormation","aws","iac templates stack cdk infrastructure",["M4.5 7L12 3.8 19.5 7 12 10.2Z","M4.5 12L12 15.2 19.5 12","M4.5 17L12 20.2 19.5 17","M8 10.2v3.5M16 10.2v3.5"]],
  ["aws-codepipeline","CodePipeline","aws","ci cd release automation deploy stages",["M4 12h16M7.5 8v8M12 8v8M16.5 8v8","M17.5 9.5L20 12l-2.5 2.5"]],
  ["aws-codebuild","CodeBuild","aws","ci build test compile container",[["r",4,4.5,16,15,2],"M9 9.5l-2.5 2.5L9 14.5M15 9.5l2.5 2.5L15 14.5M13 8.5l-2 7"]],
  ["aws-ses","AWS SES","aws","simple email service smtp transactional mail",[["r",3.5,5.5,17,13,2],"M4 7l8 6 8-6","M12 13v5.5"]],
  ["aws-amplify","AWS Amplify","aws","frontend mobile fullstack hosting appsync",["M4 18.5L10.5 6.5l2.5 4.5-4 7.5Z","M11.5 4.5l8.5 14h-3.8l-6.6-10.8Z"]],
  ["aws-ssm","Systems Manager","aws","ssm parameter store run command patch ops",[["r",4,4.5,16,15,2],"M8 9.5h8M8 13h5M8 16.5h6",["cf",16.5,13,1.1]]],
  // Cloud, Edge & SaaS providers
  ["provider-cloudflare","Cloudflare","provider","cdn dns waf edge ddos proxy cloud",["M5 17.5h12.5a3.5 3.5 0 0 0 .5-7 5 5 0 0 0-9.6-1.4A3.4 3.4 0 0 0 5 17.5Z","M18.5 7.5l2-1.5M19.5 10.5H22M17 5.5l1-2"],"orange"],
  ["provider-cloudflare-workers","CF Workers","provider","cloudflare workers edge serverless isolate v8",["M8.5 5L4 12l4.5 7","M12 5l4.5 7-4.5 7","M16.5 5L21 12l-4.5 7"],"orange"],
  ["provider-cloudflare-r2","CF R2 Storage","provider","cloudflare r2 object bucket s3 compatible",[["r",4,5,16,14,2.5],"M7.5 15.5V8.5h3a2 2 0 0 1 0 4h-3M10 12.5l2.5 3","M14.5 10a1.8 1.8 0 0 1 3.3 1c0 1.4-2 2.4-3.3 4.5h3.5"],"amber"],
  ["provider-vercel","Vercel","provider","hosting nextjs edge serverless frontend",[["pf","12,4 20.5,19 3.5,19"]],"slate"],
  ["provider-netlify","Netlify","provider","jamstack hosting static edge functions",["M12 3.5L20.5 12 12 20.5 3.5 12Z","M7.5 12h9M12 7.5v9","M9.2 9.2l5.6 5.6"],"teal"],
  ["provider-supabase","Supabase","provider","postgres baas auth realtime storage edge",["M13 3.5L5.5 13.5h6.5L11 20.5l7.5-10h-6.5Z","M12 10.5l6.5 0"],"emerald"],
  ["provider-digitalocean","DigitalOcean","provider","droplets kubernetes app platform cloud",["M12 4a8 8 0 1 1-8 8",["rf",4,12.5,3,3,0.4],["rf",7.5,16,2.4,2.4,0.4],["rf",4.5,16.5,1.8,1.8,0.4]],"blue"],
  ["provider-oracle-cloud","Oracle Cloud","provider","oci oracle cloud infrastructure autonomous",[["r",3.5,7,17,10,5],["r",7,10,10,4,2]],"red"],
  ["provider-alibaba-cloud","Alibaba Cloud","provider","aliyun cloud ecs oss",["M7 6.5c-2.2 0-3.5 1.8-3.5 5.5s1.3 5.5 3.5 5.5h2","M17 6.5c2.2 0 3.5 1.8 3.5 5.5s-1.3 5.5-3.5 5.5h-2","M9 12h6"],"orange"],
  ["provider-ibm-cloud","IBM Cloud","provider","ibm watson openshift enterprise cloud",["M6.5 18.5h11a3.8 3.8 0 0 0 .7-7.5A5.2 5.2 0 0 0 8 9.6a3.6 3.6 0 0 0-1.5 8.9Z","M8.5 12h7M8.5 15h7"],"blue"],
  ["provider-hetzner","Hetzner","provider","bare metal vps european cloud server",[["r",4,4,16,16,2],"M8.5 8v8M15.5 8v8M8.5 12h7"],"red"],
  ["provider-fly-io","Fly.io","provider","edge containers microvm global hosting",["M12 4c-3.5 0-6 2.8-6 6.2 0 4.5 6 9.8 6 9.8s6-5.3 6-9.8C18 6.8 15.5 4 12 4Z",["c",12,10.2,2.2]],"purple"],
  ["provider-render","Render","provider","paas cloud hosting web services postgres",["M5.5 19V5h8a4.5 4.5 0 0 1 0 9h-8",["cf",15.5,16.5,2.5]],"indigo"],
  ["provider-railway","Railway","provider","paas deploy infrastructure cloud containers",["M4.5 14h14a3.5 3.5 0 0 0 0-7H9a4.5 4.5 0 0 0-4.5 4.5Z","M4 17.5h16M7 17.5v2M12 17.5v2M17 17.5v2"],"slate"],
  ["provider-heroku","Heroku","provider","paas dynos hosting salesforce cloud",[["r",4.5,3.5,15,17,2.2],"M8.5 17V7M15.5 17v-5c0-1.5-1.5-2-3.5-2s-3.5 1-3.5 2","M14 7.5l1.5-1.5"],"purple"],
  ["provider-fastly","Fastly","provider","cdn edge compute varnish cache",[["c",12,13,6.8],"M12 6.2V3.8M9.5 3.8h5M12 13l3.2-3.2",["cf",12,13,1.3]],"red"],
  ["provider-akamai","Akamai","provider","cdn edge security linode cloud",["M17.5 17.5A8 8 0 1 1 17.5 6.5","M14.5 15.2a4.8 4.8 0 1 1 0-6.4","M9.5 12h8"],"cyan"],
  ["provider-snowflake","Snowflake","provider","data cloud warehouse sql analytics",["M12 3.5v17M4.6 7.8l14.8 8.4M19.4 7.8L4.6 16.2","M10 5l2 2 2-2M10 19l2-2 2 2M5.5 10.5L7.5 9.5 7 7.2M18.5 13.5l-2 1 .5 2.3"],"cyan"],
  ["provider-databricks","Databricks","provider","lakehouse spark delta ml mosaic ai",["M12 3.5L4 7.8 12 12l8-4.2Z","M4 11.2L12 15.5l8-4.3","M4 15.2L12 19.5l8-4.3","M4 7.8v3.4M20 7.8v3.4"],"red"],
  ["provider-confluent","Confluent","provider","managed kafka streaming flink event mesh",["M17.5 7.5A7.5 7.5 0 1 0 17.5 16.5","M15 9.8a4.2 4.2 0 1 0 0 4.4",["cf",17.5,12,1.8]],"blue"],
  ["provider-neon","Neon Postgres","provider","serverless postgresql branching database",[["r",4,4,16,16,3],"M8.5 16V8l7 8V8"],"emerald"],
  ["provider-planetscale","PlanetScale","provider","mysql vitess serverless sharded database",[["c",12,12,8],"M6.5 17.5L17.5 6.5","M11 19.8L19.8 11"],"slate"],
  ["provider-turso","Turso","provider","libsql sqlite edge database",["M6 7h12l-2 11-4 2.5L8 18Z",["cf",9.5,11.5,1.2],["cf",14.5,11.5,1.2],"M9.5 15.2h5"],"teal"],
  ["provider-upstash","Upstash","provider","serverless redis kafka qstash vector",["M5 17a7 7 0 0 1 14 0","M8.5 17a3.5 3.5 0 0 1 7 0","M12 17v-3.5",["cf",12,17,1.4]],"emerald"],
  ["provider-stripe","Stripe","provider","payments billing checkout fintech api",[["r",4,4,16,16,3],"M15 9.2c-.8-.8-2-1.2-3.2-1.2-1.8 0-3 .9-3 2.1 0 2.6 6.4 1.6 6.4 4.5 0 1.4-1.3 2.4-3.3 2.4-1.4 0-2.7-.4-3.5-1.2"],"indigo"],
  ["provider-twilio","Twilio","provider","sms voice messaging communications api",[["c",12,12,8],["cf",9.2,9.2,1.8],["cf",14.8,9.2,1.8],["cf",9.2,14.8,1.8],["cf",14.8,14.8,1.8]],"red"],
  ["provider-sendgrid","SendGrid","provider","email delivery transactional smtp marketing",[["r",4,10,5.5,5.5,0.5],["r",9.5,10,5.5,5.5,0.5],["r",9.5,4.5,5.5,5.5,0.5],["r",15,4.5,5.5,5.5,0.5],["r",4,15.5,5.5,5.5,0.5],["rf",15,4.5,5.5,5.5,0.5]],"blue"],
  ["provider-resend","Resend","provider","developer email api transactional react email",[["r",4,4,16,16,3],"M8.5 16.5v-9h4.2a2.6 2.6 0 0 1 0 5.2H8.5M12.5 12.7l3 3.8"],"slate"],
  ["provider-auth0","Auth0","provider","authentication identity sso oauth okta",["M6.5 4.5h11l2 6.5-7.5 9-7.5-9Z","M12 8.2l1.1 2.8 3 .2-2.3 1.9.7 2.9L12 14.4 9.5 16l.7-2.9-2.3-1.9 3-.2Z"],"orange"],
  ["provider-okta","Okta","provider","identity sso enterprise auth directory",[["c",12,12,8],["c",12,12,3.8]],"blue"],
  ["provider-clerk","Clerk","provider","auth users session passkeys identity",[["c",12,12,3.2],"M17.5 6.5A8 8 0 0 0 6.5 6.5","M6.5 17.5a8 8 0 0 0 11 0"],"purple"],
  ["provider-slack","Slack","provider","chat messaging alerts webhooks collaboration",["M9.5 4.5v15M14.5 4.5v15M4.5 9.5h15M4.5 14.5h15",["cf",6.5,6.5,1.3],["cf",17.5,6.5,1.3],["cf",6.5,17.5,1.3],["cf",17.5,17.5,1.3]],"purple"],
  ["provider-discord","Discord","provider","community bot chat webhook voice",["M6.5 7c2.2-1.2 8.8-1.2 11 0 1.5 2.5 2 5.5 2 9-1.8 1.5-4 2-5.5 2l-1-1.8h-2L10 18c-1.5 0-3.7-.5-5.5-2 0-3.5.5-6.5 2-9Z",["cf",9.5,12.2,1.3],["cf",14.5,12.2,1.3]],"indigo"],
  ["provider-jira","Jira","provider","atlassian issues agile tickets backlog",["M19.5 5.5l-7.5 7.5-3.2-3.2 4.3-4.3Z","M14.5 10.5L7 18l-2.5-2.5 5-5Z","M12 13l-2.5 5.5 5-2.5Z"],"blue"],
  ["provider-linear","Linear","provider","issues project tracking roadmap engineering",[["c",12,12,8],"M5.5 13.5l5 5M5 10l9 9M7.2 6.8l10 10"],"indigo"],
  ["provider-notion","Notion","provider","wiki docs knowledge base workspace",[["r",4.5,4,15,16,2],"M8.5 16.5V8l7 8.5V8","M7.2 8h2.6M14.2 8h2.6"],"slate"],
  ["provider-figma","Figma","provider","design ui ux prototype tokens",["M9.5 4h2.5v5.3H9.5a2.65 2.65 0 0 1 0-5.3Z","M12 4h2.5a2.65 2.65 0 0 1 0 5.3H12Z","M9.5 9.3H12v5.3H9.5a2.65 2.65 0 0 1 0-5.3Z",["c",14.6,12,2.6],"M9.5 14.6H12v2.7a2.65 2.65 0 1 1-2.5-2.7Z"],"rose"],
  ["provider-pagerduty","PagerDuty","provider","incident on-call alerting escalation sre",["M7.5 19.5v-15h5.5a4.5 4.5 0 0 1 0 9H7.5","M7.5 19.5h3"],"green"],
  ["provider-launchdarkly","LaunchDarkly","provider","feature flags experiments rollout toggles",["M6.5 20V4.5","M6.5 5.5h11l-2.5 4 2.5 4h-11Z"],"cyan"],
  ["provider-posthog","PostHog","provider","product analytics session replay feature flags",["M4.5 16.5c0-4.2 3.2-7.5 7.5-7.5s7.5 3.3 7.5 7.5Z","M7.5 9.5L6 6M11 8.5V5M14.5 9L16 5.5M17.5 11.5L20 9",["cf",15,13.5,1.1]],"amber"],
  // Databases, caching, search & data pipelines
  ["data-postgresql","PostgreSQL","data","postgres pg sql pgvector relational rdbms",["M6.5 10.5C6.5 6.5 9 4.5 12.5 4.5c3.2 0 5.5 2 5.5 5.2 0 3.2-1.5 5.3-3.2 6.3v2.8a1.5 1.5 0 0 1-3 0v-3.5","M6.5 10.5c-1.5.5-2.5 2-2.5 3.8 0 1.8 1.2 3 2.8 3 1.4 0 2.5-.8 3-2",["cf",13.5,8.8,1]],"blue"],
  ["data-mysql","MySQL","data","sql relational database innodb dolphin",["M4.5 17.5c2-6 5.5-11 10.5-11 2.2 0 3.5 1.2 4.5 3-1.8.2-3 1-3.8 2.2.8 1.5.5 3.5-1 4.8-1.5-1.5-3.2-2-5.2-1.5-1.5.4-3.2 1.4-5 2.5Z",["cf",14.2,9.2,0.9]],"cyan"],
  ["data-sqlite","SQLite","data","embedded local sql file database feather",["M5 19.5c1-5.5 4.5-11.5 14-15-1 5.5-4.5 10.5-10.5 12.5","M5 19.5L13.5 11","M11 8.5l2.5 2.5M14.5 6.5l2 2"],"blue"],
  ["data-sqlserver","SQL Server","data","mssql microsoft tsql relational database",["M5 6.5c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6S15.9 3.9 12 3.9 5 5 5 6.5Z","M5 6.5v11c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6v-11","M9.5 12h5v4.5h-5ZM12 12v4.5M9.5 14.2h5"],"red"],
  ["data-oracle-db","Oracle DB","data","oracle plsql enterprise relational database",["M5 6.5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5S15.9 4 12 4 5 5.1 5 6.5Z","M5 6.5v11c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-11",["r",8.2,12.2,7.6,3.8,1.9]],"red"],
  ["data-mariadb","MariaDB","data","mysql fork sql relational database",["M4.5 16.5c1.5-2.5 3.5-4 6-4.5 1.8-.3 3.2-2.5 3.8-5.5 1.2 1 2 2.8 1.8 4.8 1.5.5 2.8 1.8 3.4 3.5-3.2 1.8-9.5 2.5-15 1.7Z",["cf",13.8,10,0.9]],"amber"],
  ["data-cockroachdb","CockroachDB","data","distributed sql resilient multi-region",["M12 4L5 8.2v7.6L12 20l7-4.2V8.2Z","M9 9.5l3 3 3-3M12 12.5v4.5M8.5 14.5l3.5-2 3.5 2"],"purple"],
  ["data-mongodb","MongoDB","data","nosql document json bson atlas database",["M12 3.5c3.8 3.8 5.2 7.2 5.2 10.2 0 3.2-2.2 5.3-5.2 6.3-3-1-5.2-3.1-5.2-6.3 0-3 1.4-6.4 5.2-10.2Z","M12 8.5V21"],"green"],
  ["data-cassandra","Cassandra","data","apache cassandra nosql wide column ring",["M3.5 12s3.5-5.5 8.5-5.5S20.5 12 20.5 12s-3.5 5.5-8.5 5.5S3.5 12 3.5 12Z",["c",12,12,3],["cf",12,12,1.2]],"cyan"],
  ["data-scylladb","ScyllaDB","data","nosql low latency wide column c++",[["c",12,10,4.5],"M7.5 14.5c-1.5 2-2 3.5-1.5 5M10 14.5c-.5 2-.5 3.5 0 5M14 14.5c.5 2 .5 3.5 0 5M16.5 14.5c1.5 2 2 3.5 1.5 5",["cf",10.4,9.5,0.9],["cf",13.6,9.5,0.9]],"blue"],
  ["data-neo4j","Neo4j","data","graph database cypher nodes relationships",[["c",7.5,8,3.2],["c",17.2,7.5,2.2],["c",15.8,16.8,3.2],["c",6.2,16.5,2],"M10.7 7.8l4.3-.2M9.8 10.3l3.8 4.2M8.2 16.6l4.4.1"],"cyan"],
  ["data-clickhouse","ClickHouse","data","olap columnar realtime analytics sql",[["rf",4.5,5,2.2,14,0.6],["rf",8.2,5,2.2,14,0.6],["rf",11.9,5,2.2,14,0.6],["rf",15.6,5,2.2,14,0.6],["rf",19.3,10,2.2,4,0.6]],"amber"],
  ["data-duckdb","DuckDB","data","in-process olap parquet analytics sql",[["c",12,12,8],["cf",9.8,12,2.8],["r",13.8,10.5,3.5,3,1.5]],"amber"],
  ["data-influxdb","InfluxDB","data","time series metrics telemetry iot",["M12 3.5L20 9.5l-3 10H7l-3-10Z","M12 3.5l5 16M4 9.5h16M7 19.5l10-10"],"indigo"],
  ["data-timescaledb","TimescaleDB","data","time series postgres hypertable metrics",["M5 6.5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5S15.9 4 12 4 5 5.1 5 6.5Z","M5 6.5v11c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-11","M8.5 15.5l2.2-2.5 2 1.5 2.8-3"],"amber"],
  ["data-redis","Redis","data","cache in-memory key-value pubsub streams",["M12 4.5L3.8 8.5 12 12.5 20.2 8.5Z","M3.8 12.2L12 16.2l8.2-4","M3.8 15.8L12 19.8l8.2-4","M12 6.8l.8 1.4 1.6.3-1.2 1 .3 1.5-1.5-.8-1.5.8.3-1.5-1.2-1 1.6-.3Z"],"red"],
  ["data-memcached","Memcached","data","distributed memory object cache",[["r",4,5,16,14,2],"M7.5 15.5v-7l4.5 4.5 4.5-4.5v7"],"emerald"],
  ["data-valkey","Valkey","data","open source redis fork cache key-value",["M12 3.5l7.5 4.3v8.4L12 20.5 4.5 16.2V7.8Z","M8.5 9.2L12 15.5l3.5-6.3",["cf",12,8.2,1.1]],"indigo"],
  ["data-etcd","etcd","data","distributed kv consensus raft kubernetes store",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M8.5 10.2h7M8.5 13.8h7M12 7v10"],"blue"],
  ["data-elasticsearch","Elasticsearch","data","elastic full-text search logs lucene",[["c",12,12,8],"M5 9.2h10.5a2.5 2.5 0 0 1 0 5H5","M5.5 14.5h9"],"amber"],
  ["data-opensearch","OpenSearch","data","search analytics vector open source lucene",["M12 4a8 8 0 1 0 8 8","M12 4a8 8 0 0 1 8 8h-8Z",["cf",15.5,8.5,1.3]],"blue"],
  ["data-meilisearch","Meilisearch","data","instant search rust typo-tolerant engine",["M4.5 17.5l4-11h3l-4 11Z","M10 17.5l4-11h3l-4 11Z","M15.5 17.5l4-11"],"rose"],
  ["data-pinecone","Pinecone","data","vector database rag embeddings similarity",["M12 3.5c3.5 2.5 5.5 5.8 5.5 9.5 0 3.5-2.5 6.5-5.5 7.5-3-1-5.5-4-5.5-7.5 0-3.7 2-7 5.5-9.5Z","M8 9.5l4 2.5 4-2.5M7 13.5l5 3 5-3M12 3.5v17"],"teal"],
  ["data-qdrant","Qdrant","data","vector database rust embeddings similarity",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M12 7.5L16 9.8v4.4L12 16.5 8 14.2V9.8Z","M14.5 14.5L19.5 19.5"],"rose"],
  ["data-weaviate","Weaviate","data","vector database semantic search graphql",["M4 7.5L7.5 17l4.5-6.5L16.5 17 20 7.5",["cf",12,7,1.5]],"green"],
  ["data-milvus","Milvus","data","vector database billion scale embeddings",["M4.5 16.5c2-6 5-10 7.5-10s5.5 4 7.5 10","M7.5 16.5c1.5-3.5 3-5.5 4.5-5.5s3 2 4.5 5.5","M4.5 16.5h15"],"cyan"],
  ["data-chroma","Chroma","data","chromadb vector embeddings ai memory",["M4 12a5 5 0 0 1 10 0 5 5 0 0 1-10 0Z","M10 12a5 5 0 0 1 10 0 5 5 0 0 1-10 0Z","M12 8.2v7.6"],"orange"],
  ["data-kafka","Apache Kafka","data","streaming event log broker topics partitions",[["c",9.5,12,2.4],["c",9.5,5,1.7],["c",9.5,19,1.7],["c",16.5,7.5,1.7],["c",16.5,16.5,1.7],"M9.5 6.7v2.9M9.5 14.4v2.9M11.6 10.8l3.4-2.3M11.6 13.2l3.4 2.3"],"slate"],
  ["data-rabbitmq","RabbitMQ","data","amqp message broker queue exchange routing",["M6.5 10V4.5h2.5V10M11.5 10V4.5H14V10",["r",5.5,10,13,9.5,2],["r",12.5,13,3.5,3.5,0.8]],"orange"],
  ["data-nats","NATS","data","jetstream messaging pubsub lightweight broker",["M4 5h16v11h-6.5L10 19.5V16H4Z","M8.5 13V8l7 5V8"],"green"],
  ["data-pulsar","Apache Pulsar","data","messaging streaming multi-tenant pubsub",["M3.5 12h4c1.5-5 3-7 4.5-7s3 2 4.5 7h4","M3.5 15.5h5c1.5 2.5 2.5 3.5 3.5 3.5s2-1 3.5-3.5h5"],"blue"],
  ["data-spark","Apache Spark","data","pyspark distributed analytics big data etl",["M12 3l2.2 6.5L20.5 8l-4.5 5 3.5 6-6.5-2.5L9.5 21l-.5-6.5-6-2 5.8-3.2Z"],"orange"],
  ["data-flink","Apache Flink","data","stream processing stateful realtime events",["M6 17.5C6 11 10 5.5 16.5 5c1.5 3-1 6-4 7.5 3.5.5 5.5 2.5 5 5.5-3.5 1-8.5.5-11.5-.5Z",["cf",13.5,8.2,0.9]],"rose"],
  ["data-airflow","Apache Airflow","data","dag workflow scheduler pipeline orchestration",["M12 12L6.5 4.5 12 6.5Z","M12 12l7.5-5.5L17.5 12Z","M12 12l5.5 7.5L12 17.5Z","M12 12L4.5 17.5 6.5 12Z",["cf",12,12,1.5]],"teal"],
  ["data-dbt","dbt","data","data build tool sql elt transformation models",["M6 6l6 4.5L18 6l-4.5 6 4.5 6-6-4.5L6 18l4.5-6Z",["cf",12,12,1.3]],"orange"],
  ["data-iceberg","Apache Iceberg","data","open table format lakehouse parquet",["M5 13L10 5l4 4 3-3 2.5 7Z","M3.5 13h17","M6 13l3 7 3.5-2 3 2 2.5-7"],"cyan"],
  ["data-delta-lake","Delta Lake","data","acid lakehouse parquet databricks tables",["M12 4L4 19h16Z","M12 4v15","M8.5 15.5h7"],"blue"],
  ["data-minio","MinIO","data","s3 compatible object storage self-hosted",["M5 19V6l7 8 7-8v13","M5 11.5l7 7.5 7-7.5"],"rose"],
  ["data-trino","Trino","data","presto federated sql query engine analytics",[["c",12,12,8],"M8 9h8M12 9v8","M9.5 14h5"],"purple"],
  ["data-dagster","Dagster","data","data orchestration assets pipeline python",[["r",4.5,4.5,6,6,1.2],["r",13.5,4.5,6,6,1.2],["r",4.5,13.5,6,6,1.2],["r",13.5,13.5,6,6,1.2],"M10.5 7.5h3M7.5 10.5v3M16.5 10.5v3"],"indigo"],
  // Containers, IaC, CI/CD, networking & observability
  ["infra-docker","Docker","infra","containers whale oci image dockerfile",[["r",6.5,8.5,2.8,2.5,0.3],["r",9.8,8.5,2.8,2.5,0.3],["r",13.1,8.5,2.8,2.5,0.3],["r",9.8,5.5,2.8,2.5,0.3],"M3.5 12.5h14.2c1.2-.8 2.2-1 2.8-2.2.8 1.2.8 2.8-.2 3.8-1.5 3.2-5 5.4-9.8 5.4-4.5 0-7-2.2-7-7Z",["cf",7.8,15.2,0.9]],"blue"],
  ["infra-kubernetes","Kubernetes","infra","k8s cluster pods helm orchestration cncf",["M12 3.2L19 6.6l1.7 7.6-4.8 6H8.1l-4.8-6L5 6.6Z",["c",12,12.2,4],["c",12,12.2,1.5],"M12 3.2v5M19 6.6l-3.8 3M15.9 20.2l-2-4.4M8.1 20.2l2-4.4M5 6.6l3.8 3"],"blue"],
  ["infra-helm","Helm","infra","kubernetes charts package manager k8s",[["c",12,12,5.5],["c",12,12,1.8],"M12 3.5v17M3.5 12h17M6 6l12 12M18 6L6 18"],"indigo"],
  ["infra-podman","Podman","infra","rootless containers oci daemonless linux",[["c",12,13.5,6.2],["c",9.8,11.5,1.6],["c",14.2,11.5,1.6],"M10.5 15.5c.8.8 2.2.8 3 0","M8.5 7.5L7.5 4.8M15.5 7.5l1-2.7"],"purple"],
  ["infra-containerd","containerd","infra","oci container runtime cri cncf",[["r",4.5,3.5,15,17,1.5],["r",8,7.5,8,9,1],"M16 7.5V3.5M12 11v2.5"],"slate"],
  ["infra-istio","Istio","infra","service mesh mtls traffic envoy k8s",["M5 17.5h14l-7 2.8Z","M11 4.5L5.5 15.5H11Z","M13 3.5l5.5 12H13Z"],"blue"],
  ["infra-envoy","Envoy","infra","proxy sidecar service mesh l7 cncf",["M6 4.5h12l2.5 7.5L18 19.5H6L3.5 12Z","M8.5 9h7M8.5 12h5.5M8.5 15h7"],"purple"],
  ["infra-argocd","Argo CD","infra","gitops kubernetes continuous delivery sync",[["c",12,11,6.2],["cf",9.8,10.5,1.1],["cf",14.2,10.5,1.1],"M9.5 13.5c1 1 4 1 5 0","M6.5 17.5L5 20.5M10 17.2v3.3M14 17.2v3.3M17.5 17.5l1.5 3"],"orange"],
  ["infra-flux","Flux CD","infra","gitops kubernetes reconciliation cncf",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M8.5 15.5V8.5h6.5M8.5 12h4.8"],"blue"],
  ["infra-dapr","Dapr","infra","distributed application runtime sidecar pubsub",[["r",4,8,16,10,1.5],["r",6.5,5,11,3,0.8],"M4 18h16M8.5 11.5h7M8.5 14.5h5"],"cyan"],
  ["infra-nginx","NGINX","infra","reverse proxy web server ingress load balancer",["M12 3.2L19.8 7.6v8.8L12 20.8 4.2 16.4V7.6Z","M8.5 16V8l7 8V8"],"green"],
  ["infra-traefik","Traefik","infra","edge router reverse proxy ingress kubernetes",[["c",12,12,8],"M8 9h8M12 9v8","M8.5 6.8l3.5-1.6 3.5 1.6"],"cyan"],
  ["infra-haproxy","HAProxy","infra","tcp http load balancer proxy high availability",[["c",5.5,12,2.2],["c",18.5,6.5,2],["c",18.5,12,2],["c",18.5,17.5,2],"M7.7 12h8.8M7.5 11L16.7 7.3M7.5 13l9.2 3.7"],"blue"],
  ["infra-caddy","Caddy","infra","automatic https tls reverse proxy web server",[["c",12,12,8],["r",8.5,11.2,7,5.2,1.2],"M10 11.2V9.5a2 2 0 0 1 4 0v1.7"],"emerald"],
  ["infra-kong","Kong Gateway","infra","api gateway plugins mesh ingress",["M6 19.5l2.5-6 3.5 2 3.5-2 2.5 6","M7.5 11.5L12 4.5l4.5 7-4.5 2.5Z"],"teal"],
  ["infra-terraform","Terraform","infra","hashicorp iac hcl provisioning state",["M4.5 5l5.5 3.2v6.2L4.5 11.2Z","M11 8.6l5.5 3.2V18L11 14.8Z","M11 15.8l5.5 3.2v-5.8","M17.5 8.6l2.5-1.4v6.2l-2.5 1.4Z"],"purple"],
  ["infra-opentofu","OpenTofu","infra","iac open source terraform hcl infrastructure",[["r",5,8.5,14,11,2],"M9 8.5V6.5a3 3 0 0 1 6 0v2","M9.5 13.5l1.5 1.5 3.5-3.5"],"amber"],
  ["infra-pulumi","Pulumi","infra","iac infrastructure as code typescript python",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M9 16V8.5h3.5a2.3 2.3 0 0 1 0 4.6H9"],"purple"],
  ["infra-ansible","Ansible","infra","configuration management playbooks automation",[["c",12,12,8.2],"M8.5 16.5L12.5 7l3.2 9.5L9.8 12.2"],"red"],
  ["infra-vault","HashiCorp Vault","infra","secrets pki encryption dynamic credentials",["M4.5 5.5h15L12 20Z",["cf",10.5,9.5,0.9],["cf",13.5,9.5,0.9],["cf",12,12.5,0.9]],"slate"],
  ["infra-consul","Consul","infra","hashicorp service discovery mesh kv dns",["M15.5 7.5a6.5 6.5 0 1 0 0 9",["cf",12,12,1.8],["cf",16.5,12,1.3],["cf",19.5,9.5,1.1],["cf",19.5,14.5,1.1]],"rose"],
  ["infra-nomad","Nomad","infra","hashicorp workload orchestrator scheduler",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M8.5 15.5V9.5l3.5 3.5 3.5-3.5v6"],"emerald"],
  ["infra-packer","Packer","infra","hashicorp machine images ami golden image",["M6.5 4.5L13 8v12l-6.5-3.5Z","M13 6l4.5 2.5v8L13 14"],"cyan"],
  ["infra-git","Git","infra","version control vcs commits branches merge",["M12 3.5L20.5 12 12 20.5 3.5 12Z",["cf",10,9.5,1.3],["cf",10,15,1.3],["cf",14.5,12.5,1.3],"M10 9.5V15M10 9.5l4.5 3"],"orange"],
  ["infra-github","GitHub","infra","git repos pull requests code hosting octocat",["M9.5 18.5c-4 1.2-4-2-5.5-2.5M14.5 20v-3.2c0-1-.3-1.8-.9-2.2 2.8-.3 5.4-1.4 5.4-5.8 0-1.3-.5-2.3-1.2-3.1.1-.3.5-1.5-.1-3.1 0 0-1-.3-3.2 1.2a11 11 0 0 0-5 0C7.3 3.3 6.3 3.6 6.3 3.6c-.6 1.6-.2 2.8-.1 3.1-.7.8-1.2 1.8-1.2 3.1 0 4.4 2.6 5.5 5.4 5.8-.6.4-.9 1.2-.9 2.2V20"],"slate"],
  ["infra-github-actions","GitHub Actions","infra","ci cd workflows runners automation github",[["c",12,12,8.2],"M10 8.5L16 12l-6 3.5Z"],"blue"],
  ["infra-gitlab","GitLab","infra","git repos ci cd devsecops tanuki",["M4 13.5L6.5 5.5 9.5 13h5l3-7.5 2.5 8L12 19.5Z"],"orange"],
  ["infra-bitbucket","Bitbucket","infra","atlassian git repos pipelines",["M4.5 5.5h15l-2 13.5H6.5Z",["c",12,12.5,2.5]],"blue"],
  ["infra-jenkins","Jenkins","infra","ci cd build server automation pipeline",[["c",12,10,5.2],"M8.5 15.2L6.5 20h11l-2-4.8","M10 15.5l2 2 2-2",["cf",10.2,9.5,0.9],["cf",13.8,9.5,0.9]],"red"],
  ["infra-circleci","CircleCI","infra","ci cd pipelines builds workflows",["M12 4a8 8 0 1 1-7.5 5.3",["c",12,12,2.8],"M4.5 9.3h4.7"],"slate"],
  ["infra-prometheus","Prometheus","infra","metrics scraping tsdb alerting cncf",["M12 4c2.8 2.8 4.5 5.2 4.5 8a4.5 4.5 0 0 1-9 0c0-2.8 1.7-5.2 4.5-8Z","M6.5 17.5h11M8.5 20h7"],"orange"],
  ["infra-grafana","Grafana","infra","dashboards visualization metrics observability",["M12 4.5c4.5 0 7.5 3.2 7.5 7.5 0 4-3 7.5-7.5 7.5-3.8 0-6.5-2.6-6.5-6 0-2.8 2-4.8 4.6-4.8 2.2 0 3.7 1.5 3.7 3.5 0 1.6-1.2 2.6-2.5 2.6",["cf",12,12,1.3]],"orange"],
  ["infra-opentelemetry","OpenTelemetry","infra","otel traces metrics logs instrumentation cncf",["M13.5 5.5l5 5-7.5 7.5-5-5Z","M16.5 4.5l3 3M5.5 18.5l2.5-2.5",["c",5.5,18.5,1.6]],"indigo"],
  ["infra-datadog","Datadog","infra","apm monitoring logs metrics rum security",["M6.5 6.5L5 12l2.5 6.5h9L19 12l-1.5-5.5-3.5 2h-4Z",["cf",9.8,12,1.1],["cf",14.2,12,1.1],"M11 15h2"],"purple"],
  ["infra-sentry","Sentry","infra","error tracking crashes performance tracing",["M12 4.5L4 18.5h4.2a7.5 7.5 0 0 1 7.6 0H20Z","M9.8 18.5a4.2 4.2 0 0 1 4.4 0"],"purple"],
  ["infra-jaeger","Jaeger","infra","distributed tracing spans opentracing cncf",[["c",12,12,8],"M8 14.5l3-5 2.5 3 2.5-4.5",["cf",8,14.5,1.2],["cf",16,8,1.2]],"cyan"],
  ["infra-kibana","Kibana","infra","elastic logs dashboards visualization search",["M6 4.5h12L6 19.5Z","M10.5 13.5A7.5 7.5 0 0 1 18 19.5H6"],"rose"],
  ["infra-loki","Grafana Loki","infra","log aggregation labels promtail grafana",[["rf",5,5,3,14,0.8],["rf",9.5,8.5,3,10.5,0.8],["rf",14,11.5,3,7.5,0.8],["rf",18,15,2,4,0.6]],"amber"],
  ["infra-splunk","Splunk","infra","siem logs search analytics security",["M5 6.5l14 5.5-14 5.5","M5 10.5l7.5 1.5-7.5 1.5"],"green"],
  ["infra-keycloak","Keycloak","infra","sso oidc saml iam identity provider open source",["M6 4.5h12v15H6Z","M9.5 8v8M14.5 8l-4 4 4 4"],"blue"],
  ["infra-linux","Linux","infra","ubuntu debian alpine rhel kernel os server",["M12 4.2c-2.5 0-4 2-4 4.8 0 1.8-2 4-2 6.8 0 2 1.8 3.2 4 3.2h4c2.2 0 4-1.2 4-3.2 0-2.8-2-5-2-6.8 0-2.8-1.5-4.8-4-4.8Z",["cf",10.5,8,0.8],["cf",13.5,8,0.8],"M10.8 10.2l1.2 1 1.2-1"],"amber"],
  ["infra-windows","Windows","infra","microsoft windows server desktop os",[["r",4,4.5,7,6.8,0.6],["r",13,4.5,7,6.8,0.6],["r",4,13.2,7,6.8,0.6],["r",13,13.2,7,6.8,0.6]],"azure"],
  // Languages, runtimes, frameworks & protocols
  ["tech-python","Python","tech","py pip pydantic fastapi django ml language",["M12 4c-3.5 0-3.5 1.6-3.5 3.5V9.5h7v1.5H7.2C5.2 11 4 12.2 4 14.5s1.2 3.5 3.2 3.5H9v-2c0-1.5 1.2-2.8 2.8-2.8h4.4c1.3 0 2.3-1 2.3-2.3V7.5C18.5 5.6 16.5 4 12 4Z","M12 20c3.5 0 3.5-1.6 3.5-3.5v-1.8H8.5v-1.2h8.3c2 0 3.2-1.2 3.2-3.5s-1.2-3.5-3.2-3.5H15",["cf",10.2,6.8,0.9],["cf",13.8,17.2,0.9]],"blue"],
  ["tech-typescript","TypeScript","tech","ts javascript typed frontend backend language",[["r",3.5,3.5,17,17,2.5],"M6.5 10.5h5M9 10.5V17","M17.2 11.4c-.5-.6-1.2-.9-2-.9-1.2 0-2 .6-2 1.5 0 1.8 4 1 4 3.2 0 1.1-.9 1.8-2.2 1.8-1 0-1.8-.3-2.3-1"],"blue"],
  ["tech-javascript","JavaScript","tech","js esm browser node language",[["r",3.5,3.5,17,17,2.5],"M10.5 10.5v5a1.8 1.8 0 0 1-3.3 1","M17.2 11.4c-.5-.6-1.2-.9-2-.9-1.2 0-2 .6-2 1.5 0 1.8 4 1 4 3.2 0 1.1-.9 1.8-2.2 1.8-1 0-1.8-.3-2.3-1"],"amber"],
  ["tech-csharp","C#","tech","csharp dotnet microsoft aspnet language",["M11 8.5a4.2 4.2 0 1 0 0 7","M14.5 8.5v7M17.5 8.5v7M13 10.8h6M13 13.2h6"],"purple"],
  ["tech-dotnet",".NET","tech","dotnet aspnetcore blazor csharp runtime",[["r",3.5,5,17,14,2.5],["cf",6.8,14.5,1],"M9.2 15V9l4 6V9","M15.5 9h3M17 9v6"],"indigo"],
  ["tech-go","Go","tech","golang gopher backend systems language",["M12.5 8.5a4.5 4.5 0 1 0 0 7h.5v-3h-2.5",["c",17.5,12,3],"M3.5 9.5h2.5M3 12h2M3.5 14.5h2"],"cyan"],
  ["tech-rust","Rust","tech","cargo systems wasm memory safe language",[["c",12,12,6.2],"M12 3.5V5.8M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4L18 18M18 6l-1.6 1.6M7.6 16.4L6 18","M9.5 15V9h3a1.8 1.8 0 0 1 0 3.5h-3M12.5 12.5L14.5 15"],"orange"],
  ["tech-java","Java","tech","jvm jdk spring enterprise language",["M6 10.5h9.5v4.5a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4Z","M15.5 11.5h2a2 2 0 0 1 0 4h-2","M8.5 7.5c0-1.5 1.5-1.5 1.5-3M12 7.5c0-1.5 1.5-1.5 1.5-3","M5.5 20.5h11"],"red"],
  ["tech-kotlin","Kotlin","tech","jvm android multiplatform language",["M5 5h14L12 12l7 7H5Z","M5 12l7-7"],"purple"],
  ["tech-swift","Swift","tech","ios macos apple mobile language",["M4.5 16c4 3.5 10.5 3 14.5-.5-1.5-1-2.5-2.5-2.5-4.5 0-2.5-1.2-4.8-3.5-6.5 1 2.2 1 4.2-.5 5.8-2.2-1.5-4.2-3.5-6-5.5 1.2 3 3.2 5.5 5.5 7.2-2.5.5-5-.5-7.5-2.5Z"],"orange"],
  ["tech-cpp","C / C++","tech","cpp c systems native performance language",["M11 8.5a4.2 4.2 0 1 0 0 7","M14 10v4M12 12h4M18 10v4M16 12h4"],"blue"],
  ["tech-ruby","Ruby","tech","gem rails scripting language",["M7 5h10l3.5 4.5L12 19.5 3.5 9.5Z","M3.5 9.5h17M7 5l2.5 4.5L12 19.5l2.5-10L17 5"],"rose"],
  ["tech-php","PHP","tech","laravel symfony web backend language",[["e",12,12,8.8,5.8],"M7.5 14v-4h1.8a1.2 1.2 0 0 1 0 2.4H7.5M11.5 10v4M14 10v4M11.5 12H14M16 14v-4h1.6a1.2 1.2 0 0 1 0 2.4H16"],"indigo"],
  ["tech-nodejs","Node.js","tech","node v8 npm javascript runtime server",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M12 7.8L16 10v4l-4 2.2L8 14v-4Z"],"green"],
  ["tech-deno","Deno","tech","typescript javascript runtime v8 edge",[["c",12,12,8],"M9.5 19.5v-4.5c0-2.5 1.8-4.5 4.2-4.5 1.8 0 3.3 1.2 3.3 2.8 0 1.4-1.2 2.2-2.5 2.2H12",["cf",13.5,12.2,0.9]],"slate"],
  ["tech-bun","Bun","tech","fast javascript typescript runtime bundler",["M4.5 14c0-4.2 3.4-7.5 7.5-7.5s7.5 3.3 7.5 7.5c0 2.5-2.5 4-7.5 4s-7.5-1.5-7.5-4Z",["cf",9.5,13.5,1],["cf",14.5,13.5,1],"M11 15.2c.6.6 1.4.6 2 0"],"amber"],
  ["tech-bash","Shell / Bash","tech","sh zsh terminal script linux unix",[["r",3.5,4.5,17,15,2],"M7 9.5l3 2.5-3 2.5M12 14.5h4.5"],"slate"],
  ["tech-powershell","PowerShell","tech","pwsh ps1 windows automation script shell",["M5.5 5h14.5l-2 14H3.5Z","M8 9.5l3.2 2.5L7.5 14.5M12 14.5h3.5"],"blue"],
  ["tech-react","React","tech","jsx tsx frontend ui component library",[["e",12,12,8.8,3.6,0],["e",12,12,8.8,3.6,60],["e",12,12,8.8,3.6,-60],["cf",12,12,1.8]],"cyan"],
  ["tech-nextjs","Next.js","tech","react ssr app router fullstack framework",[["c",12,12,8.2],"M8.5 16V8.5l8 10.5","M15.5 8.5v4.5"],"slate"],
  ["tech-vue","Vue.js","tech","nuxt frontend ui framework",["M3.5 5.5L12 19.5l8.5-14h-3.8L12 13.2 7.3 5.5Z","M7.3 5.5L12 13.2l4.7-7.7"],"emerald"],
  ["tech-angular","Angular","tech","typescript frontend framework google",["M12 3.5L4.5 6.5l1.2 10L12 20.5l6.3-4 1.2-10Z","M8.5 16L12 7.5 15.5 16M9.8 13.2h4.4"],"red"],
  ["tech-svelte","Svelte","tech","sveltekit frontend compiler ui framework",["M16.5 7.5a3.5 3.5 0 0 0-5-1L7.5 9a3.5 3.5 0 0 0 .5 6l5 2.5a3.5 3.5 0 0 1-5 1","M16.5 11.5l-5 2.5"],"orange"],
  ["tech-vite","Vite","tech","bundler build tool frontend dev server",["M4.5 5.5L12 19.5l7.5-14L12 8.2Z","M13.5 4.5l-4 7h3l-1 4.5 4-7h-3Z"],"purple"],
  ["tech-tailwind","Tailwind CSS","tech","css styling utility design system",["M5 10.5c1-2.8 2.8-4 5.2-3.5 2.5.5 3.2 2.8 5.2 3.3 1.5.4 2.8-.2 3.6-1.8-1 2.8-2.8 4-5.2 3.5-2.5-.5-3.2-2.8-5.2-3.3-1.5-.4-2.8.2-3.6 1.8Z","M4 15.5c1-2.8 2.8-4 5.2-3.5 2.5.5 3.2 2.8 5.2 3.3 1.5.4 2.8-.2 3.6-1.8-1 2.8-2.8 4-5.2 3.5-2.5-.5-3.2-2.8-5.2-3.3-1.5-.4-2.8.2-3.6 1.8Z"],"cyan"],
  ["tech-flutter","Flutter","tech","dart mobile cross-platform ui google",["M13.5 4L5.5 12l2.5 2.5L18.5 4Z","M13.5 12.5l-4 4 4 4h5l-4-4 4-4Z"],"blue"],
  ["tech-android","Android","tech","mobile kotlin compose google apk",["M5.5 15.5a6.5 6.5 0 0 1 13 0Z","M8.5 9.5L6.5 6.5M15.5 9.5l2-3",["cf",9.5,13,0.9],["cf",14.5,13,0.9],"M5.5 15.5v3h13v-3"],"green"],
  ["tech-apple","Apple / iOS","tech","ios macos swift mobile app store",["M12 8c-2-1.2-5-.6-5.5 2.5-.5 3.5 1.5 8 4 8 .8 0 1.2-.5 1.5-.5s.7.5 1.5.5c2.2 0 4-3.8 4.2-6.2-1.8-.8-2.2-3-.5-4.3-1.2-1.2-3.2-1.2-5.2 0Z","M12 7.5c0-2 1.2-3.2 2.8-3.5"],"slate"],
  ["tech-fastapi","FastAPI","tech","python async api pydantic starlette uvicorn",[["c",12,12,8.2],"M12.8 6.5L8.2 13h4.2l-1.2 4.5 4.6-6.5h-4.2Z"],"teal"],
  ["tech-django","Django","tech","python web framework orm rest",["M10.5 5v11.5H7.2a2.8 2.8 0 0 1 0-5.6h3.3","M15 9.5v6.5c0 2-1.2 3.2-3 3.5",["cf",15,6.2,1.1]],"green"],
  ["tech-flask","Flask","tech","python microframework wsgi api",["M9.5 4h5M10.5 4v4.5L6 17a2 2 0 0 0 1.8 3h8.4A2 2 0 0 0 18 17l-4.5-8.5V4","M8 14.5c2-1 6 1 8 0"],"slate"],
  ["tech-spring","Spring Boot","tech","java kotlin jvm microservice framework",["M12 3.5L19.5 7.8v8.4L12 20.5 4.5 16.2V7.8Z","M8.5 15.5c3.5.5 6.8-1.5 7.2-6.5-4.8.4-6.8 3.2-7.2 6.5Z","M8.5 15.5l4-4"],"green"],
  ["tech-express","Express","tech","nodejs http middleware web api",["M4.5 8.5h5.5M4.5 12h4.8M4.5 15.5h5.5M4.5 8.5v7","M13 8.5l6.5 7M19.5 8.5l-6.5 7"],"slate"],
  ["tech-nestjs","NestJS","tech","typescript nodejs backend framework",["M5 14c1-5 4.5-8.5 9.5-8.5 2.5 0 4.5 1.2 5 3.2-2.2-.2-4 .8-4.5 2.5 2 .5 3.5 2 3.5 4-2.5 3-7 4-11 2.2-1.5-.7-2.5-1.8-2.5-3.4Z",["cf",12,10.5,1.1]],"rose"],
  ["tech-rails","Ruby on Rails","tech","ror web mvc ruby framework",["M5 18.5C6.5 10.5 11.5 6 19.5 5.5","M9.5 18.5c1-5 4.5-8 10-8.5","M6.5 15.5l3.5.5M8.5 12l3 .8M11.5 9l2.5 1.2M15.5 7l1.8 1.6"],"red"],
  ["tech-celery","Celery","tech","python distributed task queue worker async",["M8 19.5V10c0-2.5 1.8-4.5 4-4.5s4 2 4 4.5v9.5","M12 5.5v14M8 12.5h8M8 16h8"],"green"],
  ["tech-rest","REST / HTTP","tech","http https json openapi endpoint api",[["r",3.5,5.5,17,13,2.5],"M7 10h10M14.5 7.8L17 10l-2.5 2.2M17 14H7M9.5 11.8L7 14l2.5 2.2"],"teal"],
  ["tech-graphql","GraphQL","tech","gql schema query mutation api",["M12 4L19 8v8l-7 4-7-4V8Z","M12 4l7 12H5Z",["cf",12,4,1.5],["cf",19,8,1.5],["cf",19,16,1.5],["cf",12,20,1.5],["cf",5,16,1.5],["cf",5,8,1.5]],"rose"],
  ["tech-grpc","gRPC","tech","protobuf rpc http2 streaming microservice",["M4.5 8.5h15M16 5.5l3.5 3-3.5 3","M19.5 15.5h-15M8 12.5l-3.5 3 3.5 3",["cf",9.5,8.5,1.1],["cf",14.5,15.5,1.1]],"teal"],
  ["tech-websocket","WebSocket","tech","ws wss realtime bidirectional stream socket",["M4.5 9.5l5.5-5.5 3.5 3.5M19.5 14.5L14 20l-3.5-3.5","M9 12h6M12 9l3 3-3 3"],"indigo"],
  ["tech-oauth","OAuth / OIDC","tech","authentication authorization sso pkce token",[["c",9.5,12,5.2],["c",14.5,12,5.2],"M12 9.5v5"],"amber"],
  ["tech-jwt","JWT","tech","json web token bearer claims auth",["M12 3.5v17M4.6 7.8l14.8 8.4M19.4 7.8L4.6 16.2",["cf",12,3.5,1.3],["cf",12,20.5,1.3],["cf",4.6,7.8,1.3],["cf",19.4,16.2,1.3],["cf",19.4,7.8,1.3],["cf",4.6,16.2,1.3]],"rose"],
  // Core development & infrastructure
  ["dev-api","API / Service","dev","rest graphql grpc endpoint microservice",["M8.5 5C6.5 5 6.5 6.5 6.5 9c0 1.5-1.2 3-2.5 3 1.3 0 2.5 1.5 2.5 3 0 2.5 0 4 2 4","M15.5 5c2 0 2 1.5 2 4 0 1.5 1.2 3 2.5 3-1.3 0-2.5 1.5-2.5 3 0 2.5 0 4-2 4",["cf",12,12,1.5]]],
  ["dev-database","Database","dev","sql postgres sqlite storage persistence",["M5 6.5c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8-3.1-2.8-7-2.8-7 1.2-7 2.8Z","M5 6.5v11c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-11","M5 12c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8"]],
  ["dev-cache","Cache","dev","memory redis memcached fast store",["M12 4L4 8.5 12 13l8-4.5Z","M4 13l8 4.5 8-4.5","M13 6.5l-2.5 3.5h2.2l-.7 2.5 2.5-3.5h-2.2z"]],
  ["dev-queue","Queue / Broker","dev","kafka rabbitmq sqs topic message",["M4 7.5h11.5M4 16.5h11.5M6.5 10v4M10 10v4M13.5 10v4","M16.5 12h4M18 9.5L20.5 12 18 14.5"]],
  ["dev-container","Container","dev","docker oci pod image runtime",[["r",3.5,6.5,17,11,2],"M8 6.5v11M12 6.5v11M16 6.5v11"]],
  ["dev-worker","Worker / Job","dev","daemon processor batch consumer background",[["c",12,12,3],["c",12,12,6],"M12 4.5v1.5M12 18v1.5M4.5 12H6M18 12h1.5M6.7 6.7l1.1 1.1M16.2 16.2l1.1 1.1M17.3 6.7l-1.1 1.1M7.8 16.2l-1.1 1.1"]],
  ["dev-cron","Scheduler / Cron","dev","timer schedule periodic job",[["c",12,12,8],"M12 7.5V12l3.2 2"]],
  ["dev-webhook","Webhook / Event","dev","callback trigger hook push signal",[["c",6.5,16.5,2.2],["c",17.5,16.5,2.2],["c",12,6.5,2.2],"M10.7 8.4L7.7 14.6M13.3 8.4l3 6.2M8.7 16.5h6.6"]],
  ["dev-repo","Git Repository","dev","github git source code branch",[["c",7,6,2],["c",7,18,2],["c",17,9,2],"M7 8v8M17 11c0 3.5-3 4.5-10 4.5"]],
  ["dev-cicd","CI/CD Pipeline","dev","build deploy actions release workflow",["M19.5 11a7.5 7.5 0 0 0-14-3.5M4.5 4.5v3.5H8","M4.5 13a7.5 7.5 0 0 0 14 3.5M19.5 19.5V16H16","M9.5 12.2l1.8 1.8 3.5-3.8"]],
  ["dev-user","User / Actor","dev","person operator customer human",[["c",12,8,3.5],"M5 19.5a7 7 0 0 1 14 0"]],
  ["dev-browser","Web App","dev","frontend browser spa ui client",[["r",3.5,4.5,17,15,2],"M3.5 9h17",["cf",6.5,6.8,0.9],["cf",9.2,6.8,0.9]]],
  ["dev-mobile","Mobile App","dev","ios android phone client",[["r",7,3.5,10,17,2],"M10.5 17.5h3"]],
  ["dev-security","Auth / Security","dev","lock jwt oauth firewall tls",[["r",5.5,11,13,9,2],"M8.5 11V8a3.5 3.5 0 0 1 7 0v3",["cf",12,15.5,1.3]]],
  ["dev-network","Load Balancer","dev","ingress dns proxy router network cdn",["M4 12h5.5M14.5 6.5L9.5 12l5 5.5M14.5 6.5H19M14.5 12H19M14.5 17.5H19",["cf",19,6.5,1.3],["cf",19,12,1.3],["cf",19,17.5,1.3]]],
  ["dev-observability","Observability","dev","telemetry metrics prometheus grafana tracing",["M3.5 12h3.5l2.2-6 3.6 12 2.4-6H20.5"]],
  ["dev-server","Server / Host","dev","rack host machine compute bare metal",[["r",4,4,16,6.5,1.5],["r",4,13.5,16,6.5,1.5],["cf",7.5,7.2,1],["cf",7.5,16.8,1],"M11 7.2h6M11 16.8h6"]],
  ["dev-cluster","Cluster / Nodes","dev","nodes fleet distributed mesh topology",[["r",8.5,3.5,7,5,1.2],["r",3.5,15.5,7,5,1.2],["r",13.5,15.5,7,5,1.2],"M10.5 8.5L7.5 15.5M13.5 8.5l3 7M10.5 18h3"]],
  ["dev-storage","Object Storage","dev","bucket files blob disk archive",["M4.5 7.5L12 4l7.5 3.5v9L12 20l-7.5-3.5Z","M4.5 7.5L12 11l7.5-3.5M12 11v9"]],
  ["dev-firewall","Firewall / WAF","dev","security wall filter rules block",[["r",3.5,5,17,14,1.8],"M3.5 9.7h17M3.5 14.3h17M9.2 5v4.7M14.8 5v4.7M12 9.7v4.6M9.2 14.3V19M14.8 14.3V19"]],
  ["dev-dns","DNS","dev","domain resolver nameserver records routing",[["c",12,12,8],"M4.2 12h15.6M12 4c2.8 2.4 3.8 5 3.8 8s-1 5.6-3.8 8c-2.8-2.4-3.8-5-3.8-8S9.2 6.4 12 4Z",["cf",12,12,1.5]]],
  ["dev-cdn","CDN / Edge","dev","edge pop cache distribution global network",[["c",12,12,3],["c",12,4.5,1.5],["c",12,19.5,1.5],["c",4.5,12,1.5],["c",19.5,12,1.5],"M12 6v3M12 15v3M6 12h3M15 12h3"]],
  ["dev-email","Email / SMTP","dev","mail message notification inbox smtp",[["r",3.5,5.5,17,13,2],"M4 7l8 5.8L20 7"]],
  ["dev-notification","Notification","dev","bell alert push paging alarm",["M6.5 15.5V11a5.5 5.5 0 0 1 11 0v4.5L19.5 18h-15Z","M10 18a2 2 0 0 0 4 0M12 3.5V5.5"]],
  ["dev-cli","CLI / Terminal","dev","command line console tool shell",[["r",3.5,5,17,14,2.2],"M7.5 10l2.8 2.2-2.8 2.2M12 14.5h4.5",["cf",17.5,8,0.9]]],
  ["dev-sdk","SDK / Library","dev","package module client library plugin",["M5 6.5h5.5v5.5H5ZM13.5 6.5H19V12h-5.5ZM5 14h5.5v5.5H5ZM13.5 14H19v5.5h-5.5Z","M10.5 9.2h3M7.8 12v2M16.2 12v2"]],
  ["dev-analytics","Analytics / BI","dev","charts dashboard report metrics kpi",["M4.5 19.5h15",["r",6,13,2.6,6.5,0.5],["r",10.7,9.5,2.6,10,0.5],["r",15.4,5.5,2.6,14,0.5]]],
  ["dev-key","Secret / Key","dev","api key credential certificate token vault",[["c",8,12,3.8],"M11.8 12H20M16 12v3M19 12v2.2"]],
  ["dev-document","Document / File","dev","spec json yaml markdown pdf file",["M6 3.5h8.5L18.5 7.5V20.5H6Z","M14.5 3.5v4h4M8.5 11.5h7M8.5 15h7M8.5 18h4"]],
  ["dev-cloud","Cloud","dev","generic cloud region environment boundary",["M6.5 18.5h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 9.2 3.8 3.8 0 0 0 6.5 18.5Z"]],
];
const iconMap = new Map(
  iconDefs.map(([id, label, category, tags, shapes, accent]) => [
    id,
    {
      id,
      label,
      category,
      tags,
      shapes,
      accent: accent || categoryAccent[category] || "teal",
    },
  ]),
);
export const catalog = {
  shapes: shapeList.map(([id]) => id),
  colors: colorList.map(([id]) => id),
  lineStyles: lineStyleList.map(([id]) => id).filter(Boolean),
  routings: ["orthogonal", "straight", "curved"],
  directions: directionList.map(([id]) => id),
  categories: iconCategories.map(([id, label]) => ({ id, label })),
  icons: iconDefs.map(([id, label, category, tags, , accent]) => ({
    id,
    label,
    category,
    tags,
    accent: accent || categoryAccent[category] || "teal",
  })),
};
function parseHex(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}
function toHex(rgb) {
  return (
    "#" +
    rgb
      .map((n) =>
        Math.max(0, Math.min(255, Math.round(n)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
function mixHex(a, b, ratio) {
  const c1 = parseHex(a),
    c2 = parseHex(b);
  return toHex(c1.map((v, i) => v * (1 - ratio) + c2[i] * ratio));
}
function resolveColor(color, mode, t) {
  if (!color) return null;
  const named = palette[mode][color];
  if (named) return named;
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return null;
  const [r, g, b] = parseHex(color);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const dark = mode === "dark";
  const stroke = dark && lum < 0.28 ? mixHex(color, "#ffffff", 0.42) : color;
  const ink = dark
    ? lum < 0.35
      ? mixHex(color, "#ffffff", 0.5)
      : mixHex(color, "#ffffff", 0.2)
    : lum > 0.5
      ? mixHex(color, "#111111", 0.42)
      : mixHex(color, "#111111", 0.18);
  return {
    fill: mixHex(t.paper, color, dark ? 0.22 : 0.11),
    badge: mixHex(t.paper, color, dark ? 0.32 : 0.18),
    stroke,
    ink,
  };
}
function drawIconSvg(parent, id, attrs, color) {
  const def = iconMap.get(id);
  if (!def) return null;
  const svg = element(parent, "svg", {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: color,
    "stroke-width": 1.8,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    ...attrs,
  });
  for (const item of def.shapes) {
    if (typeof item === "string") element(svg, "path", { d: item });
    else if (item[0] === "f")
      element(svg, "path", { d: item[1], fill: color, stroke: "none" });
    else if (item[0] === "c")
      element(svg, "circle", { cx: item[1], cy: item[2], r: item[3] });
    else if (item[0] === "cf")
      element(svg, "circle", {
        cx: item[1],
        cy: item[2],
        r: item[3],
        fill: color,
        stroke: "none",
      });
    else if (item[0] === "r")
      element(svg, "rect", {
        x: item[1],
        y: item[2],
        width: item[3],
        height: item[4],
        rx: item[5] ?? 0,
      });
    else if (item[0] === "rf")
      element(svg, "rect", {
        x: item[1],
        y: item[2],
        width: item[3],
        height: item[4],
        rx: item[5] ?? 0,
        fill: color,
        stroke: "none",
      });
    else if (item[0] === "e")
      element(svg, "ellipse", {
        cx: item[1],
        cy: item[2],
        rx: item[3],
        ry: item[4],
        ...(item[5]
          ? { transform: `rotate(${item[5]} ${item[1]} ${item[2]})` }
          : {}),
      });
    else if (item[0] === "p") element(svg, "polygon", { points: item[1] });
    else if (item[0] === "pf")
      element(svg, "polygon", {
        points: item[1],
        fill: color,
        stroke: "none",
      });
  }
  return svg;
}
function drawIconBadge(g, id, x, y, boxSize, colorSpec) {
  if (!id || !iconMap.has(id)) return false;
  element(g, "rect", {
    x,
    y,
    width: boxSize,
    height: boxSize,
    rx: Math.max(5, Math.round(boxSize * 0.24)),
    fill: colorSpec.badge,
    stroke: colorSpec.stroke,
    "stroke-opacity": 0.3,
    "stroke-width": 1,
  });
  const pad = Math.round(boxSize * 0.18);
  drawIconSvg(
    g,
    id,
    {
      x: x + pad,
      y: y + pad,
      width: boxSize - pad * 2,
      height: boxSize - pad * 2,
    },
    colorSpec.ink,
  );
  return true;
}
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
function port(p, side, shape = "card") {
  if (shape === "parallelogram") {
    const s = Math.min(Math.round(p.w * 0.14), 34);
    if (side === "left") return [p.x + s / 2, p.y + p.h / 2];
    if (side === "right") return [p.x + p.w - s / 2, p.y + p.h / 2];
    if (side === "top") return [p.x + (p.w + s) / 2, p.y];
    return [p.x + (p.w - s) / 2, p.y + p.h];
  }
  if (shape === "document" && side === "bottom") {
    const wave = Math.min(p.h * 0.14, 22);
    return [p.x + p.w / 2, p.y + p.h - wave];
  }
  if (shape === "cloud") {
    if (side === "top") return [p.x + p.w * 0.5, p.y + p.h * 0.04];
    if (side === "bottom") return [p.x + p.w * 0.5, p.y + p.h * 0.96];
    if (side === "left") return [p.x + p.w * 0.03, p.y + p.h * 0.58];
    return [p.x + p.w * 0.97, p.y + p.h * 0.58];
  }
  return [
    p.x + (side === "left" ? 0 : side === "right" ? p.w : p.w / 2),
    p.y + (side === "top" ? 0 : side === "bottom" ? p.h : p.h / 2),
  ];
}
function portNormal(side) {
  return side === "left"
    ? [-1, 0]
    : side === "right"
      ? [1, 0]
      : side === "top"
        ? [0, -1]
        : [0, 1];
}
function cubicPoint(p0, p1, p2, p3, u) {
  const m = 1 - u;
  return [
    m * m * m * p0[0] +
      3 * m * m * u * p1[0] +
      3 * m * u * u * p2[0] +
      u * u * u * p3[0],
    m * m * m * p0[1] +
      3 * m * m * u * p1[1] +
      3 * m * u * u * p2[1] +
      u * u * u * p3[1],
  ];
}
function points(e, places, components) {
  const pa = places.get(e.start),
    pb = places.get(e.end);
  const sa = components?.get(pa.component)?.shape || "card",
    sb = components?.get(pb.component)?.shape || "card";
  const a = port(pa, e.outPort, sa),
    b = port(pb, e.inPort, sb);
  const routing = e.routing || "orthogonal";
  if (routing === "straight" || e.via.length) return [a, ...e.via, b];
  const horizontal = (side) => ["left", "right"].includes(side);
  if (horizontal(e.outPort) !== horizontal(e.inPort))
    return [a, horizontal(e.outPort) ? [b[0], a[1]] : [a[0], b[1]], b];
  const axis = horizontal(e.outPort) ? 0 : 1;
  if (a[1 - axis] === b[1 - axis]) return [a, b];
  const mid = (a[axis] + b[axis]) / 2;
  return [
    a,
    a.map((v, i) => (i === axis ? mid : v)),
    b.map((v, i) => (i === axis ? mid : v)),
    b,
  ];
}
function edgePath(e, places, components) {
  const pa = places.get(e.start),
    pb = places.get(e.end);
  const sa = components?.get(pa.component)?.shape || "card",
    sb = components?.get(pb.component)?.shape || "card";
  const a = port(pa, e.outPort, sa),
    b = port(pb, e.inPort, sb);
  const routing = e.routing || "orthogonal";
  if (routing !== "curved") {
    const pts = points(e, places, components);
    return {
      d: "M" + pts.map(([u, v]) => u + " " + v).join("L"),
      pts,
      mid: null,
    };
  }
  if (!e.via.length) {
    const n1 = portNormal(e.outPort),
      n2 = portNormal(e.inPort);
    const bend = Math.max(
      40,
      Math.min(220, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.45),
    );
    const c1 = [a[0] + n1[0] * bend, a[1] + n1[1] * bend],
      c2 = [b[0] + n2[0] * bend, b[1] + n2[1] * bend];
    const pts = [];
    for (let i = 0; i <= 16; i++) pts.push(cubicPoint(a, c1, c2, b, i / 16));
    return {
      d: `M${a[0]} ${a[1]}C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${b[0]} ${b[1]}`,
      pts,
      mid: cubicPoint(a, c1, c2, b, 0.5),
    };
  }
  const raw = [a, ...e.via, b];
  let d = `M${raw[0][0]} ${raw[0][1]}`;
  const pts = [raw[0]];
  for (let i = 0; i < raw.length - 1; i++) {
    const p0 = raw[Math.max(0, i - 1)],
      p1 = raw[i],
      p2 = raw[i + 1],
      p3 = raw[Math.min(raw.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6],
      c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p2[0]} ${p2[1]}`;
    for (let j = 1; j <= 8; j++) pts.push(cubicPoint(p1, c1, c2, p2, j / 8));
  }
  return { d, pts, mid: pts[Math.floor(pts.length / 2)] };
}
function shapeBox(p, shape) {
  const { x, y, w, h } = p;
  if (shape === "cylinder") {
    const ry = Math.min(Math.round(h * 0.12), 24);
    return {
      x: x + 18,
      y: y + ry * 2 + 2,
      w: Math.max(40, w - 36),
      h: Math.max(30, h - ry * 3 - 4),
      align: "left",
    };
  }
  if (shape === "queue") {
    const rx = Math.min(Math.round(w * 0.1), 24);
    return {
      x: x + rx + 12,
      y: y + 4,
      w: Math.max(40, w - rx * 3 - 18),
      h: Math.max(30, h - 8),
      align: "left",
    };
  }
  if (shape === "diamond")
    return {
      x: x + w * 0.2,
      y: y + h * 0.15,
      w: Math.max(40, w * 0.6),
      h: Math.max(30, h * 0.7),
      align: "center",
    };
  if (shape === "circle")
    return {
      x: x + w * 0.14,
      y: y + h * 0.12,
      w: Math.max(40, w * 0.72),
      h: Math.max(30, h * 0.76),
      align: "center",
    };
  if (shape === "pill") {
    const pad = Math.max(22, Math.min(w, h) * 0.26);
    return {
      x: x + pad,
      y: y + 4,
      w: Math.max(40, w - pad * 2),
      h: Math.max(30, h - 8),
      align: "center",
    };
  }
  if (shape === "hexagon") {
    const cut = Math.min(Math.round(w * 0.14), 36);
    return {
      x: x + cut + 10,
      y: y + 4,
      w: Math.max(40, w - (cut + 10) * 2),
      h: Math.max(30, h - 8),
      align: "left",
    };
  }
  if (shape === "parallelogram") {
    const s = Math.min(Math.round(w * 0.14), 34);
    return {
      x: x + s + 10,
      y: y + 4,
      w: Math.max(40, w - (s + 10) * 2),
      h: Math.max(30, h - 8),
      align: "left",
    };
  }
  if (shape === "cloud")
    return {
      x: x + w * 0.14,
      y: y + h * 0.18,
      w: Math.max(40, w * 0.72),
      h: Math.max(30, h * 0.72),
      align: "center",
    };
  if (shape === "document") {
    const wave = Math.min(h * 0.14, 22);
    return {
      x: x + 18,
      y: y + 4,
      w: Math.max(40, w - 36),
      h: Math.max(30, h - wave * 1.6 - 6),
      align: "left",
    };
  }
  if (shape === "rectangle")
    return {
      x: x + 18,
      y: y + 6,
      w: Math.max(40, w - 36),
      h: Math.max(30, h - 10),
      align: "left",
    };
  return { x: x + 20, y, w: Math.max(40, w - 40), h, align: "left" };
}
function drawShape(g, shape, p, fill, stroke, accentBar, capFill) {
  const { x, y, w, h } = p;
  if (shape === "rectangle") {
    rect(g, p, fill, stroke, 2);
    element(g, "rect", {
      x: x + 1,
      y: y + 1,
      width: Math.max(2, w - 2),
      height: 5,
      fill: accentBar,
      rx: 1,
    });
    return;
  }
  if (shape === "rounded") {
    rect(g, p, fill, stroke, Math.min(24, w / 4, h / 4));
    return;
  }
  if (shape === "pill") {
    rect(g, p, fill, stroke, Math.min(w, h) / 2);
    return;
  }
  if (shape === "circle") {
    element(g, "ellipse", {
      cx: x + w / 2,
      cy: y + h / 2,
      rx: w / 2,
      ry: h / 2,
      fill,
      stroke,
      "stroke-width": 2,
    });
    return;
  }
  if (shape === "diamond") {
    element(g, "polygon", {
      points: `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`,
      fill,
      stroke,
      "stroke-width": 2,
      "stroke-linejoin": "round",
    });
    return;
  }
  if (shape === "hexagon") {
    const c = Math.min(Math.round(w * 0.14), 36);
    element(g, "polygon", {
      points: `${x + c},${y} ${x + w - c},${y} ${x + w},${y + h / 2} ${x + w - c},${y + h} ${x + c},${y + h} ${x},${y + h / 2}`,
      fill,
      stroke,
      "stroke-width": 2,
      "stroke-linejoin": "round",
    });
    return;
  }
  if (shape === "parallelogram") {
    const s = Math.min(Math.round(w * 0.14), 34);
    element(g, "polygon", {
      points: `${x + s},${y} ${x + w},${y} ${x + w - s},${y + h} ${x},${y + h}`,
      fill,
      stroke,
      "stroke-width": 2,
      "stroke-linejoin": "round",
    });
    return;
  }
  if (shape === "cylinder") {
    const rx = w / 2,
      ry = Math.min(Math.round(h * 0.12), 24);
    element(g, "path", {
      d: `M${x} ${y + ry}L${x} ${y + h - ry}A${rx} ${ry} 0 0 0 ${x + w} ${y + h - ry}L${x + w} ${y + ry}Z`,
      fill,
      stroke,
      "stroke-width": 2,
    });
    element(g, "ellipse", {
      cx: x + rx,
      cy: y + ry,
      rx,
      ry,
      fill: capFill,
      stroke,
      "stroke-width": 2,
    });
    return;
  }
  if (shape === "queue") {
    const rx = Math.min(Math.round(w * 0.1), 24),
      ry = h / 2;
    element(g, "path", {
      d: `M${x + rx} ${y}L${x + w - rx} ${y}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}L${x + rx} ${y + h}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`,
      fill,
      stroke,
      "stroke-width": 2,
    });
    element(g, "ellipse", {
      cx: x + w - rx,
      cy: y + ry,
      rx,
      ry,
      fill: capFill,
      stroke,
      "stroke-width": 2,
    });
    return;
  }
  if (shape === "document") {
    const wave = Math.min(h * 0.14, 22),
      r = 6;
    element(g, "path", {
      d: `M${x + r} ${y}L${x + w - r} ${y}Q${x + w} ${y} ${x + w} ${y + r}L${x + w} ${y + h - wave}Q${x + w * 0.75} ${y + h - wave * 2} ${x + w / 2} ${y + h - wave}Q${x + w * 0.25} ${y + h} ${x} ${y + h - wave}L${x} ${y + r}Q${x} ${y} ${x + r} ${y}Z`,
      fill,
      stroke,
      "stroke-width": 2,
    });
    return;
  }
  if (shape === "cloud") {
    const sx = (v) => x + (v / 100) * w,
      sy = (v) => y + (v / 100) * h;
    element(g, "path", {
      d: `M${sx(22)} ${sy(96)}L${sx(78)} ${sy(96)}C${sx(92)} ${sy(96)} ${sx(100)} ${sy(84)} ${sx(100)} ${sy(66)}C${sx(100)} ${sy(48)} ${sx(92)} ${sy(36)} ${sx(78)} ${sy(35)}C${sx(78)} ${sy(16)} ${sx(66)} ${sy(4)} ${sx(50)} ${sy(4)}C${sx(34)} ${sy(4)} ${sx(22)} ${sy(16)} ${sx(22)} ${sy(35)}C${sx(8)} ${sy(36)} ${sx(0)} ${sy(48)} ${sx(0)} ${sy(66)}C${sx(0)} ${sy(84)} ${sx(8)} ${sy(96)} ${sx(22)} ${sy(96)}Z`,
      fill,
      stroke,
      "stroke-width": 2,
      "stroke-linejoin": "round",
    });
    return;
  }
  // Default: Worklog card
  rect(g, p, fill, stroke, 7);
  const barH = Math.max(8, h - 32),
    barY = y + Math.round((h - barH) / 2);
  element(g, "path", {
    d: "M" + (x + 1) + " " + barY + "v" + barH,
    stroke: accentBar,
    "stroke-width": 4,
  });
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
function text(
  g,
  x,
  y,
  s,
  size,
  color,
  bold = false,
  serif = false,
  anchor = "",
) {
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
      ...(anchor ? { "text-anchor": anchor } : {}),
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
  const mode = scheme(),
    t = themes[mode],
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
  const markerCache = new Map();
  function arrowMarker(color, side) {
    const key = side + ":" + color;
    if (markerCache.has(key)) return markerCache.get(key);
    const id = "arr-" + side + "-" + markerCache.size;
    markerCache.set(key, id);
    const marker = element(defs, "marker", {
      id,
      markerUnits: "userSpaceOnUse",
      markerWidth: 16,
      markerHeight: 12,
      refX: side === "end" ? 14 : 2,
      refY: 6,
      orient: "auto",
    });
    element(marker, "path", {
      d: side === "end" ? "M0 1L14 6L0 11L3 6Z" : "M16 1L2 6L16 11L13 6Z",
      fill: color,
    });
    return id;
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
  function block(
    g,
    p,
    s,
    top,
    size,
    color,
    bold,
    limit,
    serif = false,
    region = null,
  ) {
    let y = top;
    if (!s) return y;
    const rx = region ? region.x : p.x + 20,
      rw = region ? region.w : p.w - 40,
      ry = region ? region.y : p.y,
      align = region?.align || "left";
    const tx = align === "center" ? rx + rw / 2 : rx;
    const anchor = align === "center" ? "middle" : "";
    for (const line of lines(s, Math.max(24, rw), size, bold, serif)) {
      y += size + 5;
      if (y > limit) {
        report("clipped text", p.id, line.slice(0, 50), p);
        break;
      }
      text(g, tx, ry + y, line, size, color, bold, serif, anchor);
    }
    return y;
  }
  for (const p of doc.sections) {
    if (hidden.has(p.id)) continue;
    const g = group("sections", p);
    const col = resolveColor(p.color, mode, t);
    rect(g, p, col ? col.fill : t.paper2, col ? col.stroke : t.line, 14);
    const hasIcon = p.icon && iconMap.has(p.icon);
    const iconCol =
      col ||
      (hasIcon
        ? resolveColor(iconMap.get(p.icon).accent || "teal", mode, t)
        : null);
    let titleRegion = null;
    if (hasIcon && iconCol) {
      drawIconBadge(g, p.icon, p.x + 18, p.y + 14, 30, iconCol);
      titleRegion = {
        x: p.x + 56,
        y: p.y,
        w: Math.max(40, p.w - 76),
        align: "left",
      };
    }
    // A section is headed as a Worklog page is: in the display face, at regular weight.
    block(
      g,
      p,
      p.title,
      14,
      26,
      col ? col.ink : ink,
      false,
      p.h - 8,
      true,
      titleRegion,
    );
    if (!simple) block(g, p, p.description, 54, 15, muted, false, p.h - 8);
  }
  const parked = new Set(
    doc.views.some((v) => v.id === "overview")
      ? doc.placements
          .filter(
            (p) =>
              p.section === "deployment" &&
              components.get(p.component).workload,
          )
          .map((p) => p.component)
      : [],
  );
  const visible = (p) =>
    (edit || !parked.has(p.component) || p.section === "deployment") &&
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
    if (
      e.kind === "trace" &&
      !active &&
      !edit &&
      !(selected?.[0] === "edges" && selected[1] === e.id)
    )
      continue;
    const g = group("edges", e),
      geom = edgePath(e, places, components),
      pts = geom.pts;
    const edgeCol = resolveColor(e.color, mode, t);
    const color =
      active && !e.evidence
        ? accent
        : edgeCol
          ? edgeCol.stroke
          : stroke[e.kind];
    const lblColor = active ? accent : edgeCol ? edgeCol.ink : labelInk[e.kind];
    if (trace && !active) g.setAttribute("opacity", ".18");
    const ls =
      e.lineStyle ||
      (e.kind === "queue"
        ? "dotted"
        : ["source-only", "database", "trace"].includes(e.kind)
          ? "dashed"
          : "solid");
    const dir = e.direction || "forward";
    const mStart =
      dir === "backward" || dir === "both"
        ? "url(#" + arrowMarker(color, "start") + ")"
        : "";
    const mEnd =
      dir === "forward" || dir === "both"
        ? "url(#" + arrowMarker(color, "end") + ")"
        : "";
    element(g, "path", {
      d: geom.d,
      fill: "none",
      stroke: "transparent",
      "stroke-width": 16,
    });
    if (ls === "double") {
      element(g, "path", {
        d: geom.d,
        fill: "none",
        stroke: color,
        "stroke-width": active ? 7.5 : 6,
      });
      element(g, "path", {
        d: geom.d,
        fill: "none",
        stroke: bg,
        "stroke-width": active ? 2.5 : 2,
      });
      if (mStart || mEnd)
        element(g, "path", {
          d: geom.d,
          fill: "none",
          stroke: "transparent",
          "stroke-width": 2,
          ...(mStart ? { "marker-start": mStart } : {}),
          ...(mEnd ? { "marker-end": mEnd } : {}),
        });
    } else {
      const dash =
        ls === "dotted"
          ? "3 6"
          : ls === "dashed"
            ? "10 6"
            : ls === "dash-dot"
              ? "12 5 3 5"
              : "none";
      const sw = ls === "thick" ? (active ? 6 : 4.5) : active ? 4 : 2.5;
      element(g, "path", {
        d: geom.d,
        fill: "none",
        stroke: color,
        "stroke-width": sw,
        "stroke-dasharray": dash,
        ...(ls === "dotted" || ls === "dash-dot"
          ? { "stroke-linecap": "round" }
          : {}),
        ...(mStart ? { "marker-start": mStart } : {}),
        ...(mEnd ? { "marker-end": mEnd } : {}),
      });
    }
    let longest = 0,
      mid = geom.mid;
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
        if (!geom.mid) mid = [(x + u) / 2, (y + v) / 2];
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
      text(g, r.x + 8, r.y + 18, e.label, 14, lblColor);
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
    const shape = c?.shape || "card";
    const customCol = resolveColor(c ? c.color : p.color, mode, t);
    // The card's edge takes its chosen colour or its state's colour, and text takes the readable one.
    const [color, tone] = customCol
      ? [customCol.stroke, customCol.ink]
      : state === "Proposed"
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
            : direction === "both"
              ? t.active
              : direction === "peer"
                ? accent
                : customCol
                  ? customCol.stroke
                  : c && shape !== "card"
                    ? color
                    : t.line;
    if (c) {
      const fill = customCol ? customCol.fill : t.paper;
      const capFill = customCol
        ? customCol.badge
        : mixHex(t.paper, color, mode === "dark" ? 0.2 : 0.1);
      drawShape(g, shape, p, fill, border, color, capFill);
      const inner = shapeBox(p, shape);
      const hasIcon = !!(c.icon && iconMap.has(c.icon));
      const iconCol =
        customCol ||
        (hasIcon
          ? resolveColor(iconMap.get(c.icon).accent || "teal", mode, t)
          : null);
      const meta = [c.repo || c.kind, c.trigger, c.cron, state]
        .filter(Boolean)
        .join("   /   ");
      let y = 10;
      let titleRegion = inner;
      if (hasIcon && iconCol) {
        const badgeSize = simple ? 34 : 30;
        if (inner.align === "center" || inner.w < 130) {
          drawIconBadge(
            g,
            c.icon,
            inner.x + (inner.w - badgeSize) / 2,
            inner.y + 4,
            badgeSize,
            iconCol,
          );
          y = badgeSize + 6;
        } else {
          drawIconBadge(g, c.icon, inner.x, inner.y + 10, badgeSize, iconCol);
          titleRegion = {
            ...inner,
            x: inner.x + badgeSize + 10,
            w: Math.max(40, inner.w - badgeSize - 10),
          };
        }
      }
      y = block(
        g,
        p,
        c.title,
        y,
        simple ? 32 : 19,
        ink,
        true,
        inner.h - 12,
        false,
        titleRegion,
      );
      if (hasIcon && inner.align !== "center" && inner.w >= 130)
        y = Math.max(y, (simple ? 34 : 30) + 12);
      if (simple && inner.h - y > 52) {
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
          inner.h - 10,
          false,
          inner,
        );
        if (!options.tiny && inner.h - y > 44) {
          const rows = lines(c.description, inner.w, 21);
          const count = Math.floor((inner.h - y - 14) / 26);
          const tx =
            inner.align === "center" ? inner.x + inner.w / 2 : inner.x;
          const anchor = inner.align === "center" ? "middle" : "";
          rows
            .slice(0, count)
            .forEach((line, i) =>
              text(
                g,
                tx,
                inner.y + y + 30 + i * 26,
                i === count - 1 && rows.length > count
                  ? line.slice(0, -2) + "…"
                  : line,
                21,
                muted,
                false,
                false,
                anchor,
              ),
            );
        }
      }
      if (!simple) {
        y = block(
          g,
          p,
          meta,
          y + 3,
          13,
          tone,
          true,
          inner.h - 10,
          false,
          inner,
        );
        y = block(
          g,
          p,
          c.description,
          y + 6,
          15,
          muted,
          false,
          inner.h - 10,
          false,
          inner,
        );
        y = block(
          g,
          p,
          [c.source, c.output].filter(Boolean).join(" → "),
          y + 4,
          14,
          ink,
          false,
          inner.h - 10,
          false,
          inner,
        );
        block(
          g,
          p,
          c.event,
          y + 2,
          13,
          c.event.includes("Retry") ? t.danger : muted,
          false,
          inner.h - 10,
          false,
          inner,
        );
      }
    } else {
      rect(
        g,
        p,
        customCol ? customCol.fill : t.wash,
        customCol ? customCol.stroke : t.line,
        7,
      );
      const hasIcon = !!(p.icon && iconMap.has(p.icon));
      const iconCol =
        customCol ||
        (hasIcon
          ? resolveColor(iconMap.get(p.icon).accent || "teal", mode, t)
          : null);
      let noteRegion = null;
      if (hasIcon && iconCol) {
        drawIconBadge(g, p.icon, p.x + 16, p.y + 10, 24, iconCol);
        noteRegion = {
          x: p.x + 48,
          y: p.y,
          w: Math.max(40, p.w - 64),
          align: "left",
        };
      }
      const y = block(
        g,
        p,
        p.title,
        8,
        simple ? 23 : 18,
        customCol ? customCol.ink : t.teal,
        true,
        p.h - 10,
        false,
        noteRegion,
      );
      if (!simple || !options.tiny)
        block(
          g,
          p,
          p.description,
          Math.max(y + 3, hasIcon ? 38 : 0),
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
  shape: "Shape",
  color: "Color",
  icon: "Icon",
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
  lineStyle: "Line style",
  routing: "Line path",
  direction: "Direction",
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
      "aside{width:296px;padding:14px;overflow:auto;flex-shrink:0;background:var(--paper);border-right:1px solid var(--line);scrollbar-color:var(--edge) var(--paper)}",
      "button,input,textarea,select{font:inherit;color:var(--ink);border-radius:5px;max-width:100%}",
      "button{padding:4px 11px;min-height:30px;background:var(--paper);border:1px solid var(--line);cursor:pointer}",
      "input,textarea,select{padding:5px 9px;background:var(--paper);border:1px solid var(--edge)}",
      "select{cursor:pointer}",
      "button:hover{border-color:var(--teal);background:var(--wash)}",
      "button.primary{background:var(--teal);border-color:var(--teal);color:var(--bg)}",
      "button:disabled{opacity:.45;cursor:not-allowed}",
      ":focus-visible{outline:2px solid var(--teal);outline-offset:1px}",
      "aside button,aside select,aside input:not([type=checkbox]):not([type=color]),textarea{width:100%;margin:3px 0;text-align:left}",
      "input[type=checkbox]{accent-color:var(--teal);width:15px;height:15px;margin:0 6px;vertical-align:middle}",
      "textarea{min-height:74px;resize:vertical}",
      "label,small,summary{display:block;margin:8px 0 3px;color:var(--muted);font-size:12px}",
      "summary{cursor:pointer}",
      "h3{font:400 22px/1.2 " +
        display +
        ";letter-spacing:-.03em;margin:4px 0 10px;overflow-wrap:anywhere}",
      "p{margin:0 0 10px;overflow-wrap:anywhere}",
      ".trace-head{display:flex;align-items:center;gap:10px;margin:4px 0 10px}",
      ".trace-head h3{margin:0;flex:1;min-width:0}",
      ".trace-icon{width:32px;height:32px;border-radius:7px;display:grid;place-items:center;flex-shrink:0;border:1px solid var(--line)}",
      ".swatches{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin:4px 0 6px}",
      "aside .swatches button{width:100%;min-height:26px;height:26px;padding:0;margin:0;border-radius:5px;display:grid;place-items:center;border:2px solid transparent;position:relative}",
      "aside .swatches button[aria-pressed=true]{border-color:var(--ink);box-shadow:0 0 0 1px var(--paper) inset}",
      "aside .swatches button.swatch-default{background:linear-gradient(135deg,var(--paper) 45%,var(--edge) 46%,var(--edge) 54%,var(--paper) 55%);border:1px solid var(--edge)}",
      "aside .swatches button.swatch-default[aria-pressed=true]{border:2px solid var(--ink)}",
      ".color-custom{display:flex;align-items:center;gap:6px;margin:2px 0 6px}",
      ".color-custom input[type=color]{width:34px;height:28px;padding:2px;cursor:pointer;flex-shrink:0;border:1px solid var(--edge);background:var(--paper)}",
      ".color-custom span{flex:1;min-width:0;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      "aside .color-custom button{width:auto;margin:0;padding:2px 8px;min-height:26px;font-size:12px}",
      ".icon-row{display:flex;align-items:center;gap:6px;margin:4px 0}",
      ".icon-preview{width:30px;height:30px;border-radius:6px;border:1px solid var(--line);display:grid;place-items:center;flex-shrink:0;background:var(--bg)}",
      ".icon-name{flex:1;min-width:0;font-size:12px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      "aside .icon-row button{width:auto;margin:0;padding:3px 8px;min-height:28px;font-size:12px;flex-shrink:0}",
      ".icon-drawer{border:1px solid var(--line);border-radius:6px;padding:8px;margin:4px 0 8px;background:var(--bg)}",
      ".icon-cats{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 6px}",
      "aside .icon-cats button{width:auto;margin:0;padding:2px 7px;min-height:24px;font-size:11px;text-align:center}",
      "aside .icon-cats button[aria-pressed=true]{background:var(--teal);border-color:var(--teal);color:var(--bg)}",
      ".icon-count{margin:2px 0 4px;font-size:11px;color:var(--muted)}",
      ".icon-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;max-height:260px;overflow:auto;padding-right:2px}",
      "aside .icon-grid button{width:100%;margin:0;padding:6px 3px;min-height:54px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;text-align:center;font-size:10px;line-height:1.15}",
      "aside .icon-grid button[aria-pressed=true]{border-color:var(--teal);background:var(--wash)}",
      ".icon-grid button span{max-width:100%;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}",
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
      "@media(max-width:700px){aside{position:absolute;inset:0 auto 0 0;z-index:2;width:min(88%,300px)}.mini{width:90px;height:60px}.bar{padding:5px;gap:4px}.bar button{padding:4px 6px}}",
    ].join(""),
  );
  const wrap = html(root, "div", null, { className: "wrap" }),
    bar = html(wrap, "div", null, { className: "bar" }),
    tools = html(wrap, "div", null, { className: "bar" }),
    crumbs = html(wrap, "nav", null, { className: "bar" }),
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
    saving = false,
    iconOpen = false,
    iconCat = "all",
    iconSearch = "",
    iconTarget = "";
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
    const iconInfo = c.icon ? iconMap.get(c.icon) : null;
    const extra = iconInfo ? " " + iconInfo.label + " " + iconInfo.tags : "";
    return Object.entries(filter).every(
      ([k, v]) =>
        !v ||
        (k === "q"
          ? (Object.values(c).join(" ") + extra)
              .toLowerCase()
              .includes(v.toLowerCase())
          : c[k] === v),
    );
  }
  let activeView = null;
  const trail = [];
  const home = () => find("views", "overview");
  function navigation() {
    crumbs.replaceChildren();
    crumbs.style.display = !edit && trail.length ? "flex" : "none";
    for (const id of trail) {
      const view = find("views", id);
      if (!view) continue;
      if (crumbs.childElementCount) html(crumbs, "span", "›");
      button(crumbs, view.title, () => openView(view));
    }
    if (!edit && trail.length && doc.edges.some((e) => e.evidence))
      html(
        crumbs,
        "small",
        "Green · observed    /    Blue · configured    /    Gray · source    /    Amber · check    /    Purple · proposed",
      );
  }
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
    const mark = (id, dir) => {
      if (!id || id === trace) return;
      const prev = result.get(id);
      if (!prev) result.set(id, dir);
      else if (prev !== dir) result.set(id, "both");
    };
    for (const e of doc.edges) {
      const a = find("placements", e.start)?.component,
        b = find("placements", e.end)?.component;
      const dir = e.direction || "forward";
      if (dir === "forward") {
        if (a === trace) mark(b, "down");
        if (b === trace) mark(a, "up");
      } else if (dir === "backward") {
        if (a === trace) mark(b, "up");
        if (b === trace) mark(a, "down");
      } else if (dir === "both") {
        if (a === trace) mark(b, "both");
        if (b === trace) mark(a, "both");
      } else {
        if (a === trace) mark(b, "peer");
        if (b === trace) mark(a, "peer");
      }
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
  function focus(id, clicked) {
    const p = clicked || doc.placements.find((p) => p.component === id);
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
          shape: "card",
          color: "",
          icon: "",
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
          color: "",
          icon: "",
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
  function field(obj, k, values, direct = false) {
    if (k === "refs") return linked(obj);
    const label = html(side, "label", words[k]);
    const v = obj[k];
    if (values) {
      if (direct) {
        const list = html(label, "select", null, {
          title: words[k],
          ariaLabel: words[k],
        });
        for (const [value, text] of values)
          html(list, "option", text, { value });
        list.value =
          v && values.some(([val]) => val === v) ? v : values[0][0];
        list.onchange = () => change(() => (obj[k] = list.value));
        return;
      }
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
  function colorField(obj) {
    const mode = scheme(),
      cur = obj.color || "";
    html(side, "small", words.color);
    const grid = html(side, "div", null, {
      className: "swatches",
      role: "group",
      ariaLabel: "Color palette",
    });
    const defBtn = button(
      grid,
      "",
      () => change(() => (obj.color = "")),
      "swatch-default",
    );
    defBtn.title = "Default";
    defBtn.ariaLabel = "Color: Default";
    defBtn.setAttribute("aria-pressed", String(!cur));
    for (const [id, name] of colorList) {
      const b = button(grid, "", () => change(() => (obj.color = id)));
      b.style.background = palette[mode][id].stroke;
      b.title = name;
      b.ariaLabel = "Color: " + name;
      b.setAttribute("aria-pressed", String(cur === id));
    }
    const row = html(side, "div", null, { className: "color-custom" });
    const resolved = resolveColor(cur, mode, t);
    const picker = html(row, "input", null, {
      type: "color",
      ariaLabel: "Custom color",
      title: "Custom color",
      value: /^#[0-9a-fA-F]{6}$/.test(cur)
        ? cur.toLowerCase()
        : resolved
          ? resolved.stroke
          : t.teal,
    });
    picker.onchange = () =>
      change(() => (obj.color = picker.value.toLowerCase()));
    const namedLabel = colorList.find(([id]) => id === cur)?.[1];
    html(row, "span", namedLabel || cur || "Default");
    const clear = button(row, "Reset", () => change(() => (obj.color = "")));
    clear.disabled = !cur;
  }
  function iconField(obj, targetId) {
    if (iconTarget !== targetId) {
      iconTarget = targetId;
      iconOpen = false;
      iconSearch = "";
      iconCat = "all";
    }
    const mode = scheme(),
      cur = obj.icon || "",
      def = cur ? iconMap.get(cur) : null;
    html(side, "small", words.icon);
    const row = html(side, "div", null, { className: "icon-row" });
    const preview = html(row, "div", null, { className: "icon-preview" });
    if (def) {
      const col =
        resolveColor(obj.color, mode, t) ||
        resolveColor(def.accent || "teal", mode, t);
      preview.style.background = col.badge;
      preview.style.borderColor = col.stroke;
      drawIconSvg(preview, def.id, { width: 20, height: 20 }, col.ink);
    }
    html(row, "span", def ? def.label : "No icon", { className: "icon-name" });
    const toggle = button(row, iconOpen ? "Hide icons" : "Choose icon", () => {
      iconOpen = !iconOpen;
      panel();
      if (iconOpen)
        side
          .querySelector(".icon-drawer")
          ?.scrollIntoView?.({ block: "nearest" });
    });
    toggle.setAttribute("aria-expanded", String(iconOpen));
    if (cur)
      button(row, "Clear", () => change(() => (obj.icon = ""))).ariaLabel =
        "Clear icon";
    if (!iconOpen) return;
    const drawer = html(side, "div", null, { className: "icon-drawer" });
    const search = html(drawer, "input", null, {
      type: "search",
      ariaLabel: "Filter icons",
      placeholder:
        "Search " + iconDefs.length + " icons (s3, postgres, k8s…)",
      value: iconSearch,
    });
    const cats = html(drawer, "div", null, { className: "icon-cats" });
    const countLine = html(drawer, "div", "", { className: "icon-count" });
    const grid = html(drawer, "div", null, { className: "icon-grid" });
    const catDefs = [["all", "All"], ...iconCategories];
    const catButtons = [];
    function renderIcons() {
      grid.replaceChildren();
      const terms = iconSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const matches = iconDefs.filter(([id, label, category, tags]) => {
        if (iconCat !== "all" && category !== iconCat) return false;
        if (!terms.length) return true;
        const hay = (id + " " + label + " " + category + " " + tags).toLowerCase();
        return terms.every((term) => hay.includes(term));
      });
      countLine.textContent =
        matches.length === iconDefs.length
          ? matches.length + " icons"
          : matches.length + " of " + iconDefs.length + " icons";
      if (!matches.length) {
        html(grid, "small", "No matching icons.");
        return;
      }
      for (const [id, label] of matches) {
        const entry = iconMap.get(id);
        const tile = button(grid, "", () => change(() => (obj.icon = id)));
        tile.title = label + " (" + id + ")";
        tile.ariaLabel = "Icon: " + label;
        tile.setAttribute("aria-pressed", String(cur === id));
        const col = resolveColor(entry.accent || "teal", mode, t);
        drawIconSvg(tile, id, { width: 20, height: 20 }, col.ink);
        html(tile, "span", label);
      }
    }
    for (const [cid, cname] of catDefs) {
      const b = button(cats, cname, () => {
        iconCat = cid;
        for (const [id, btn] of catButtons)
          btn.setAttribute("aria-pressed", String(id === iconCat));
        renderIcons();
      });
      b.setAttribute("aria-pressed", String(cid === iconCat));
      catButtons.push([cid, b]);
    }
    search.oninput = () => {
      iconSearch = search.value;
      renderIcons();
    };
    renderIcons();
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
      field(c, "shape", shapeList, true);
      colorField(c);
      iconField(c, "component:" + c.id);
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
      field(p, "lineStyle", lineStyleList, true);
      field(p, "routing", routingList, true);
      field(p, "direction", directionList, true);
      colorField(p);
      button(side, "Swap ends", () =>
        change(() => {
          [p.start, p.end] = [p.end, p.start];
          [p.outPort, p.inPort] = [p.inPort, p.outPort];
          p.via = [...p.via].reverse();
        }),
      );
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
    } else {
      field(p, "title");
      field(p, "description");
      if (type === "sections" || type === "annotations") {
        colorField(p);
        iconField(p, type + ":" + p.id);
      }
      for (const k of ["x", "y", "w", "h"]) field(p, k);
    }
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
    if (home()) {
      const index = trail.indexOf(v.id);
      if (index >= 0) trail.splice(index);
      else if (!trail.length && v !== home()) trail.push(home().id);
      trail.push(v.id);
    }
    trace = "";
    sel = null;
    filter = {};
    navigation();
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
  function returnToView() {
    const v = find("views", trail.at(-1));
    if (v) openView(v);
    else reset();
  }
  function panel() {
    side.replaceChildren();
    navigation();
    if (edit) return properties();
    if (sel?.[0] === "edges" && selected()?.evidence) {
      const edge = selected();
      const title = (id) => component(find("placements", id)).title;
      button(side, "Back to view", returnToView);
      html(side, "h3", title(edge.start) + " → " + title(edge.end));
      html(side, "p", edge.label || edge.kind);
      for (const part of edge.evidence.split(/(https:\/\/[^\s]+)/)) {
        if (part.startsWith("https://"))
          html(side, "a", "Inspect source ↗", {
            href: part,
            target: "_blank",
            rel: "noopener noreferrer",
          });
        else if (part.trim()) html(side, "p", part);
      }
      return;
    }
    if (trace) {
      const c = find("components", trace);
      button(side, "← All components", returnToView);
      const def = c.icon ? iconMap.get(c.icon) : null;
      if (def) {
        const mode = scheme();
        const col =
          resolveColor(c.color, mode, t) ||
          resolveColor(def.accent || "teal", mode, t);
        const head = html(side, "div", null, { className: "trace-head" });
        const badge = html(head, "div", null, { className: "trace-icon" });
        badge.style.background = col.badge;
        badge.style.borderColor = col.stroke;
        drawIconSvg(badge, def.id, { width: 20, height: 20 }, col.ink);
        html(head, "h3", c.title);
      } else html(side, "h3", c.title);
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
      for (const e of doc.edges) {
        if (!e.evidence) continue;
        const ids = [e.start, e.end].map(
          (id) => find("placements", id).component,
        );
        if (!ids.includes(trace)) continue;
        button(
          side,
          e.evidence.split(" · ")[0] +
            " · " +
            ids.map((id) => find("components", id).title).join(" → "),
          () => {
            sel = ["edges", e.id];
            trace = "";
            refresh();
          },
        );
      }
      const rel = links();
      for (const [dir, label] of [
        ["up", "Upstream"],
        ["down", "Downstream"],
      ]) {
        html(side, "small", label);
        for (const [id, d] of rel)
          if (dir === d || d === "both")
            button(side, find("components", id).title, () => focus(id));
      }
      const peers = [...rel].filter(([, d]) => d === "peer");
      if (peers.length) {
        html(side, "small", "Connected");
        for (const [id] of peers)
          button(side, find("components", id).title, () => focus(id));
      }
      return;
    }
    // In Worklog the page names the diagram and what it is linked to; an export has no page.
    if (config.offline) html(side, "h3", doc.title);
    if (doc.description) html(side, "p", doc.description);
    if (config.offline) refs(doc);
    if (activeView?.description && activeView !== home())
      html(side, "p", activeView.description);
    for (const v of doc.views)
      button(side, v.title, () => {
        trail.length = 0;
        openView(v);
      });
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
  button(bar, "Fit", () => fit(activeView || all()));
  button(bar, "Reset", () => {
    reset();
    if (home() && !edit) openView(home());
    else fit();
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
  if (config.refresh && config.save) {
    const collect = button(bar, "Refresh architecture", async () => {
      if (saving) return;
      const before = JSON.stringify(doc);
      const draft = dirty;
      saving = true;
      collect.disabled = true;
      wrap.inert = true;
      note("Checking source, deployment and runtime evidence…");
      try {
        const next = await config.refresh(structuredClone(doc));
        if (JSON.stringify(doc) !== before || !wrap.isConnected)
          throw Error(
            "Diagram changed during refresh. Edits kept. Refresh again.",
          );
        if (draft) {
          change(() => {
            doc = next;
          });
          config.stash?.(doc);
        } else {
          const revision = await config.save(
            next,
            "Refresh architecture evidence",
          );
          if (JSON.stringify(doc) !== before) {
            config.stash?.(doc);
            throw Error(
              "Evidence saved in revision " +
                revision +
                ". Local changes retained. Review before saving.",
            );
          }
          doc = next;
          undo.length = redo.length = 0;
        }
        sel = null;
        trace = "";
        const view = find("views", trail.at(-1)) || home();
        if (view && !edit) openView(view);
        refresh();
        note(
          draft
            ? "Evidence refreshed in draft. Review before saving."
            : "Refreshed. See Deployment checks for exceptions.",
        );
      } catch (e) {
        note(e.message, true);
      } finally {
        saving = false;
        wrap.inert = false;
        collect.disabled = false;
      }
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
          color: "",
          lineStyle: "",
          routing: "",
          direction: "forward",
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
    if (!t.drag && !edit && t.p?.component) {
      const next = find("views", t.p.component);
      if (home() && next && next !== activeView) openView(next);
      else focus(t.p.component, t.p);
    } else if (!t.drag && !edit && t.p?.evidence) {
      trace = "";
      side.hidden = false;
      refresh();
    } else if (edit) {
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
  const observer = new ResizeObserver(() => {
    if (activeView && !edit) fit(activeView);
    else draw(true);
  });
  observer.observe(stage);
  // The canvas follows the theme when Settings or the system changes it.
  const restyle = () => {
    skin();
    draw(true);
    if (
      !root.activeElement ||
      !["INPUT", "TEXTAREA"].includes(root.activeElement.tagName)
    )
      panel();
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
  if (!config.box && home()) openView(home());
  else fit(config.box || all());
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
