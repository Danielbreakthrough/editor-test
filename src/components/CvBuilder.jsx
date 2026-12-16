"use client";

// app/cv-builder/page.js

import { useState } from "react";
import Navbar from "./Navbar";
import { useRouter } from "next/navigation";
import { apiUrl } from "@/lib/api";
import { usePendingFiles } from "@/context/FileContext";

const emptyJob = { title: "", company: "", years: "", details: "" };
const emptyEducation = { degree: "", school: "", years: "" };

const templates = ["modern", "classic", "professional", "executive", "minimal", "creative", "academic", "technical", "ats"];
const fonts = ["Helvetica", "Times-Roman", "Courier"];
const colors = [
  { name: "Navy", value: "#1F4E79" },
  { name: "Black", value: "#202124" },
  { name: "Teal", value: "#167D8D" },
  { name: "Burgundy", value: "#7C2639" },
  { name: "Forest", value: "#2E6B4E" },
];

function safeFilename(name) {
  return `${name.trim().replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "CV"}_CV.pdf`;
}

export default function CvBuilder() {
  const router = useRouter();
  const { setResult } = usePendingFiles();

  const [fullName, setFullName] = useState("");
  const [title, setTitle] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [summary, setSummary] = useState("");
  const [skills, setSkills] = useState("");
  const [experience, setExperience] = useState([{ ...emptyJob }]);
  const [education, setEducation] = useState([{ ...emptyEducation }]);

  const [template, setTemplate] = useState("modern");
  const [layout, setLayout] = useState("one_column");
  const [color, setColor] = useState("#1F4E79");
  const [font, setFont] = useState("Helvetica");
  const [aiImprove, setAiImprove] = useState(false);
  const [ats, setAts] = useState(false);
  const [pageNumbers, setPageNumbers] = useState(true);

  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);

  function updateExperience(index, field, value) {
    setExperience((items) => items.map((item, i) => (i === index ? { ...item, [field]: value } : item)));
  }

  function updateEducation(index, field, value) {
    setEducation((items) => items.map((item, i) => (i === index ? { ...item, [field]: value } : item)));
  }

  function removeExperience(index) {
    setExperience((items) => items.filter((_, i) => i !== index));
  }

  function removeEducation(index) {
    setEducation((items) => items.filter((_, i) => i !== index));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setStatus(null);
    setLoading(true);

    const payload = {
      action: "generate",
      ai_improve: aiImprove,
      template,
      layout: ats ? "one_column" : layout,
      color,
      font,
      ats,
      page_numbers: pageNumbers,
      photo_enabled: false,
      show_photo: false,
      data: {
        full_name: fullName,
        professional_title: title,
        email,
        phone,
        location,
        summary,
        skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
        experience: experience.map((job) => ({
          ...job,
          description: job.details,
          responsibilities: job.details,
        })),
        education,
      },
    };

    try {
      const response = await fetch(apiUrl("/cv/build"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => null);
        throw new Error(errorBody?.detail || errorBody?.message || "Could not build your CV. Please check your details and try again.");
      }

      const blob = await response.blob();
      const filename = safeFilename(fullName);
      setResult({
        blob,
        url: window.URL.createObjectURL(blob),
        filename,
        contentType: "application/pdf",
        toolLabel: "CV Builder",
      });
      setStatus({ type: "success", message: "Your CV is ready — opening the preview." });
      router.push("/preview");
    } catch (err) {
      setStatus({ type: "error", message: err.message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <Navbar />
      <div className="container tool-page cv-page">
        <h1>CV Builder</h1>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Full name</label>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>

          <div className="field">
            <label>Professional title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Customer Service Officer" />
          </div>

          <div className="field">
            <label>Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>

          <div className="field">
            <label>Phone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>

          <div className="field">
            <label>Location</label>
            <input value={location} onChange={(e) => setLocation(e.target.value)} />
          </div>

          <div className="field">
            <label>Summary</label>
            <input value={summary} onChange={(e) => setSummary(e.target.value)} />
          </div>

          <h2>Experience</h2>
          {experience.map((job, index) => (
            <div key={index}>
              <div className="field">
                <label>Job title</label>
                <input value={job.title} onChange={(e) => updateExperience(index, "title", e.target.value)} />
              </div>
              <div className="field">
                <label>Company</label>
                <input value={job.company} onChange={(e) => updateExperience(index, "company", e.target.value)} />
              </div>
              <div className="field">
                <label>Years (e.g. 2022-2024)</label>
                <input value={job.years} onChange={(e) => updateExperience(index, "years", e.target.value)} />
              </div>
              <div className="field">
                <label>Details</label>
                <input value={job.details} onChange={(e) => updateExperience(index, "details", e.target.value)} />
              </div>
              {experience.length > 1 && (
                <button type="button" className="tool-card" onClick={() => removeExperience(index)}>
                  Remove this job
                </button>
              )}
            </div>
          ))}
          <button type="button" className="tool-card" onClick={() => setExperience([...experience, { ...emptyJob }])}>
            + Add another job
          </button>

          <h2>Education</h2>
          {education.map((edu, index) => (
            <div key={index}>
              <div className="field">
                <label>Degree</label>
                <input value={edu.degree} onChange={(e) => updateEducation(index, "degree", e.target.value)} />
              </div>
              <div className="field">
                <label>School</label>
                <input value={edu.school} onChange={(e) => updateEducation(index, "school", e.target.value)} />
              </div>
              <div className="field">
                <label>Years</label>
                <input value={edu.years} onChange={(e) => updateEducation(index, "years", e.target.value)} />
              </div>
              {education.length > 1 && (
                <button type="button" className="tool-card" onClick={() => removeEducation(index)}>
                  Remove this qualification
                </button>
              )}
            </div>
          ))}
          <button type="button" className="tool-card" onClick={() => setEducation([...education, { ...emptyEducation }])}>
            + Add another qualification
          </button>

          <div className="field" style={{ marginTop: 20 }}>
            <label>Skills (comma-separated)</label>
            <input value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Excel, Communication, Sales" />
          </div>

          <h2>Style &amp; options</h2>

          <div className="field">
            <label>Template</label>
            <select value={template} onChange={(e) => setTemplate(e.target.value)}>
              {templates.map((option) => (
                <option key={option} value={option}>
                  {option.replace("_", " ")}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Layout</label>
            <select value={layout} onChange={(e) => setLayout(e.target.value)} disabled={ats}>
              <option value="one_column">one column</option>
              <option value="two_column">two column</option>
            </select>
          </div>

          <div className="field">
            <label>Font</label>
            <select value={font} onChange={(e) => setFont(e.target.value)}>
              {fonts.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Accent color</label>
            <select value={color} onChange={(e) => setColor(e.target.value)}>
              {colors.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>
              <input type="checkbox" checked={aiImprove} onChange={(e) => setAiImprove(e.target.checked)} />
              {" "}AI writing improvement (improves grammar and clarity without inventing facts)
            </label>
          </div>

          <div className="field">
            <label>
              <input type="checkbox" checked={ats} onChange={(e) => setAts(e.target.checked)} />
              {" "}ATS mode (simple reading order, minimal decoration)
            </label>
          </div>

          <div className="field">
            <label>
              <input type="checkbox" checked={pageNumbers} onChange={(e) => setPageNumbers(e.target.checked)} />
              {" "}Page numbers on multi-page PDFs
            </label>
          </div>

          <button className="upload-button" type="submit" disabled={loading} style={{ width: "100%", marginTop: 20 }}>
            {loading ? "Building..." : "Build my CV"}
          </button>
        </form>

        {status && <p className={`status-message ${status.type}`}>{status.message}</p>}
      </div>
    </div>
  );
}
