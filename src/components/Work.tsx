import "./styles/Work.css";
import WorkImage from "./WorkImage";

const projects = [
  {
    name: "Enterprise Knowledge Base for AI Agents",
    category: "Konnectify · Production RAG",
    tools:
      "Multi-tenant hybrid search (pgvector HNSW + Postgres full-text, fused with RRF), parent-child chunking with Contextual Retrieval, async BullMQ ingestion, groundedness checks. Python, NestJS, PostgreSQL, Redis, LangGraph.",
    image: "/images/work-knowledge-base.svg",
    alt: "Architecture of the enterprise knowledge base: ingestion pipeline and hybrid retrieval",
  },
  {
    name: "RAG Chat AI Assistant",
    category: "Wise Work · Chat assistant",
    tools:
      "Document ingestion, semantic search and a user-selectable vector database, grounding LLM answers in external knowledge sources. Python, LangChain.",
    image: "/images/work-rag-assistant.svg",
    alt: "Architecture of the RAG chat assistant: ingestion, vector store and semantic search",
  },
];

const Work = () => {
  return (
    <div className="work-section" id="work">
      <div className="work-container section-container">
        <h2>
          My <span>Work</span>
        </h2>
        <div className="work-flex">
          {projects.map((project, index) => (
            <div className="work-box" key={project.name}>
              <div className="work-info">
                <div className="work-title">
                  <h3>0{index + 1}</h3>

                  <div>
                    <h4>{project.name}</h4>
                    <p>{project.category}</p>
                  </div>
                </div>
                <h4>Tools and features</h4>
                <p>{project.tools}</p>
              </div>
              <WorkImage image={project.image} alt={project.alt} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Work;
