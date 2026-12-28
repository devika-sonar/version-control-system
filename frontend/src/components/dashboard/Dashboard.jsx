import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import api from "../../api";
import "./dashboard.css";
import Navbar from "../Navbar";

const Dashboard = () => {
  const [repositories, setRepositories] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [suggestedRepositories, setSuggestedRepositories] = useState([]);
  const [searchResults, setSearchResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const userId = localStorage.getItem("userId");
    let isMounted = true;

    const loadDashboard = async () => {
      setLoading(true);
      setError("");

      const errors = [];

      if (userId) {
        try {
          const response = await api.get(`/repo/user/${userId}`);
          const userRepos = Array.isArray(response.data?.repositories)
            ? response.data.repositories
            : [];
          if (isMounted) {
            setRepositories(userRepos);
          }
        } catch (err) {
          errors.push(err.response?.data?.error || "Failed to load your repositories.");
          if (isMounted) {
            setRepositories([]);
          }
        }
      } else if (isMounted) {
        setRepositories([]);
      }

      try {
        const response = await api.get("/repo/all");
        const allRepos = Array.isArray(response.data) ? response.data : [];
        if (isMounted) {
          setSuggestedRepositories(allRepos);
        }
      } catch (err) {
        errors.push(err.response?.data?.error || "Failed to load suggested repositories.");
        if (isMounted) {
          setSuggestedRepositories([]);
        }
      }

      if (isMounted) {
        if (errors.length > 0) {
          setError(errors.join(" "));
        }
        setLoading(false);
      }
    };

    loadDashboard();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (searchQuery.trim() === "") {
      setSearchResults(repositories);
    } else {
      const normalizedQuery = searchQuery.toLowerCase();
      const filteredRepo = repositories.filter((repo) =>
        (repo.name || "").toLowerCase().includes(normalizedQuery)
      );
      setSearchResults(filteredRepo);
    }
  }, [searchQuery, repositories]);

  return (
    <>
      <Navbar />
      <div className="dashboard-page">
        {loading && <p className="dashboard-status">Loading repositories...</p>}
        {!loading && error && (
          <p className="dashboard-error" role="alert">
            {error}
          </p>
        )}

        <section id="dashboard">
          <aside className="dashboard-sidebar">
            <div className="dashboard-sidebar-header">
              <h3>Your Repositories</h3>
              <Link to="/create" className="btn-create-repo">
                New
              </Link>
            </div>
            <input
              type="text"
              className="dashboard-search"
              value={searchQuery}
              placeholder="Find a repository..."
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {!loading && searchResults.length === 0 ? (
              <div className="dashboard-empty-card">
                <p>
                  {searchQuery.trim()
                    ? "No repositories match your search."
                    : "You don't have any repositories yet."}
                </p>
                {!searchQuery.trim() && (
                  <Link to="/create" className="btn-create-repo-link">
                    Create your first repository
                  </Link>
                )}
              </div>
            ) : (
              <ul className="repo-list">
                {searchResults.map((repo) => (
                  <li key={repo._id} className="repo-list-item">
                    <div className="repo-list-row">
                      <Link to={`/repo/${repo._id}`} className="repo-list-name">
                        {repo.name}
                      </Link>
                      <span className="repo-badge">
                        {repo.visibility === false ? "Private" : "Public"}
                      </span>
                    </div>
                    <p className="repo-list-desc">
                      {repo.description || "No description provided."}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          <main className="dashboard-main">
            <h2>Explore Repositories</h2>
            {!loading && suggestedRepositories.length === 0 ? (
              <div className="dashboard-empty-card">
                <p>No repositories available yet. Create one to start tracking commits and issues.</p>
                <Link to="/create" className="btn-create-repo-link">
                  + New Repository
                </Link>
              </div>
            ) : (
              <div className="explore-grid">
                {suggestedRepositories.map((repo) => (
                  <div key={repo._id} className="explore-card">
                    <div className="repo-list-row">
                      <h4>
                        <Link to={`/repo/${repo._id}`}>{repo.name}</Link>
                      </h4>
                      <span className="repo-badge">
                        {repo.visibility === false ? "Private" : "Public"}
                      </span>
                    </div>
                    <p className="repo-list-desc">
                      {repo.description || "No description provided."}
                    </p>
                    <p className="repo-owner-meta">
                      Owner: {repo.owner?.username || "Unknown"}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </main>
        </section>
      </div>
    </>
  );
};

export default Dashboard;
