import "./styles/Career.css";

const career = [
  {
    role: "BE, Computer Science & Engineering",
    place: "SNS College of Engineering",
    year: "2021",
    text: "Studied Computer Science and Engineering (GPA 7.78 / 10) and captained the college cricket team.",
  },
  {
    role: "Software Engineer Trainee",
    place: "Wise Work, Bangalore",
    year: "2024",
    text: "Delivered a RAG-based Chat AI Assistant in Python and LangChain, with document ingestion, semantic search and a user-selectable vector database.",
  },
  {
    role: "Full Stack Developer (AI & Backend)",
    place: "Konnectify, Chennai",
    year: "NOW",
    text: "Building LangGraph agents and the production RAG knowledge base behind Konnectify's AI agents and support chatbot, plus the NestJS and PostgreSQL APIs for its no-code workflow builder.",
  },
];

const Career = () => {
  return (
    <div className="career-section section-container">
      <div className="career-container">
        <h2>
          My career <span>&</span>
          <br /> experience
        </h2>
        <div className="career-info">
          <div className="career-timeline">
            <div className="career-dot"></div>
          </div>
          {career.map((item) => (
            <div className="career-info-box" key={item.role}>
              <div className="career-info-in">
                <div className="career-role">
                  <h4>{item.role}</h4>
                  <h5>{item.place}</h5>
                </div>
                <h3>{item.year}</h3>
              </div>
              <p>{item.text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Career;
