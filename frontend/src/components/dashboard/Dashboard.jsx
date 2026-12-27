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
      {loading && <p className="dashboard-status">Loading repositories...</p>}
      {!loading && error && (
        <p className="dashboard-error" role="alert">
          {error}
        </p>
      )}
      <section id="dashboard">
        <aside>
          <h3>Suggested Repositories</h3>
          {!loading && suggestedRepositories.length === 0 ? (
            <p className="dashboard-empty">No suggested repositories yet.</p>
          ) : (
            suggestedRepositories.map((repo) => (
              <div key={repo._id}>
                <h4>
                  <Link to={`/repo/${repo._id}`}>{repo.name}</Link>
                </h4>
                <p>{repo.description || "No description provided."}</p>
              </div>
            ))
          )}
        </aside>
        <main>
          <h2>Your Repositories</h2>
          <div id="search">
            <input
              type="text"
              value={searchQuery}
              placeholder="Search..."
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          {!loading && searchResults.length === 0 ? (
            <p className="dashboard-empty">
              {searchQuery.trim()
                ? "No repositories match your search."
                : "You do not have any repositories yet."}
            </p>
          ) : (
            searchResults.map((repo) => (
              <div key={repo._id}>
                <h4>
                  <Link to={`/repo/${repo._id}`}>{repo.name}</Link>
                </h4>
                <p>{repo.description || "No description provided."}</p>
              </div>
            ))
          )}
        </main>
      </section>
    </>
  );
};

export default Dashboard;
