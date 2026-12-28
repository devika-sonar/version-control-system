import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../../api";
import Navbar from "../Navbar";
import "./createRepo.css";

const CreateRepo = () => {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Repository name is required.");
      return;
    }

    try {
      setError("");
      setLoading(true);
      const res = await api.post("/repo/create", {
        name: trimmedName,
        description: description.trim(),
        visibility,
      });

      const createdId = res.data?.repositoryID || res.data?.repository?._id;
      if (createdId) {
        navigate(`/repo/${createdId}`);
      } else {
        navigate("/");
      }
    } catch (err) {
      setError(err.response?.data?.error || "Failed to create repository.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Navbar />
      <div className="create-repo-page">
        <Link to="/" className="create-repo-back">
          ← Back to dashboard
        </Link>
        <h2>Create a new repository</h2>
        <p className="create-repo-subtitle">
          A repository contains your project history, commits, and issues.
        </p>

        <form className="create-repo-form" onSubmit={handleSubmit} noValidate>
          {error && (
            <p className="create-repo-error" role="alert">
              {error}
            </p>
          )}

          <div className="form-field">
            <label htmlFor="repo-name">Repository name *</label>
            <input
              id="repo-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="my-awesome-project"
              disabled={loading}
              required
            />
          </div>

          <div className="form-field">
            <label htmlFor="repo-description">Description</label>
            <textarea
              id="repo-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description of what this repository does"
              disabled={loading}
            />
          </div>

          <div className="form-field visibility-options">
            <label>Visibility</label>
            <label className="radio-option">
              <input
                type="radio"
                name="visibility"
                checked={visibility === true}
                onChange={() => setVisibility(true)}
                disabled={loading}
              />
              <span>
                <strong>Public</strong> — Anyone can see this repository and open issues.
              </span>
            </label>
            <label className="radio-option">
              <input
                type="radio"
                name="visibility"
                checked={visibility === false}
                onChange={() => setVisibility(false)}
                disabled={loading}
              />
              <span>
                <strong>Private</strong> — Only you can see this repository and its commits/issues.
              </span>
            </label>
          </div>

          <button type="submit" className="create-repo-submit" disabled={loading}>
            {loading ? "Creating..." : "Create repository"}
          </button>
        </form>
      </div>
    </>
  );
};

export default CreateRepo;
