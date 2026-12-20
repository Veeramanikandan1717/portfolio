import "./styles/About.css";

const About = () => {
  return (
    <div className="about-section" id="about">
      <div className="about-me">
        <h3 className="title">About Me</h3>
        <p className="para">
          I'm an AI Engineer with 2 years of experience building production RAG
          systems and LangGraph agents on OpenAI, Claude and Gemini, backed by
          Python, NestJS, PostgreSQL (pgvector) and BullMQ.
        </p>
      </div>
    </div>
  );
};

export default About;
