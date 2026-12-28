import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { UnderlineNav } from "@primer/react";
import { BookIcon, GitCommitIcon, FileIcon } from "@primer/octicons-react";
import api from "../../api";
import Navbar from "../Navbar";
import "./repository.css";

function formatRelativeTime(dateString) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "unknown time";

  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;

  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;

  const years = Math.floor(months / 12);
  return `${years}y ago`;
}

const COMMITS_PER_PAGE = 10;

const Repository = () => {
  const { repoId } = useParams();
  const [repo, setRepo] = useState(null);
  const [repoLoading, setRepoLoading] = useState(true);
  const [repoError, setRepoError] = useState("");

  const [activeTab, setActiveTab] = useState("commits");

  const [commits, setCommits] = useState([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    totalPages: 1,
    total: 0,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [commitsLoading, setCommitsLoading] = useState(true);
  const [commitsError, setCommitsError] = useState("");
  const [expandedCommitId, setExpandedCommitId] = useState(null);

  useEffect(() => {
    let isMounted = true;

    const loadRepo = async () => {
      try {
        setRepoLoading(true);
        setRepoError("");
        const res = await api.get(`/repo/${repoId}`);
        if (isMounted) {
          setRepo(res.data);
        }
      } catch (err) {
        if (isMounted) {
          if (err.response?.status === 404) {
            setRepoError("Repository not found or private.");
          } else {
            setRepoError(err.response?.data?.error || "Failed to load repository.");
          }
          setRepo(null);
        }
      } finally {
        if (isMounted) {
          setRepoLoading(false);
        }
      }
    };

    loadRepo();

    return () => {
      isMounted = false;
    };
  }, [repoId]);

  useEffect(() => {
    if (activeTab !== "commits") return;
    let isMounted = true;

    const loadCommits = async () => {
      try {
        setCommitsLoading(true);
        setCommitsError("");
        const res = await api.get(
          `/repo/${repoId}/commits?page=${page}&limit=${COMMITS_PER_PAGE}`
        );
        if (isMounted) {
          setCommits(Array.isArray(res.data?.commits) ? res.data.commits : []);
          if (res.data?.pagination) {
            setPagination(res.data.pagination);
          }
        }
      } catch (err) {
        if (isMounted) {
          if (err.response?.status === 404) {
            setCommitsError("Repository not found or private.");
          } else {
            setCommitsError(err.response?.data?.error || "Failed to load commits.");
          }
          setCommits([]);
        }
      } finally {
        if (isMounted) {
          setCommitsLoading(false);
        }
      }
    };

    loadCommits();

    return () => {
      isMounted = false;
    };
  }, [repoId, page, activeTab]);

  const toggleFiles = (commitId) => {
    setExpandedCommitId((prev) => (prev === commitId ? null : commitId));
  };

  return (
    <>
      <Navbar />
      <div className="repo-page">
        <div className="repo-header">
          <Link to="/" className="repo-back-link">
            ← Back to dashboard
          </Link>
          {repoLoading ? (
            <p className="repo-muted">Loading repository...</p>
          ) : repoError ? (
            <p role="alert" className="repo-error">
              {repoError}
            </p>
          ) : (
            <>
              <div className="repo-title-row">
                <h2>{repo?.name}</h2>
                <span className="repo-visibility-badge">
                  {repo?.visibility ? "Public" : "Private"}
                </span>
              </div>
              <p className="repo-muted">
                {repo?.description || "No description provided."}
              </p>
            </>
          )}
        </div>

        <UnderlineNav aria-label="Repository navigation">
          <UnderlineNav.Item
            aria-current={activeTab === "overview" ? "page" : undefined}
            icon={BookIcon}
            onClick={() => setActiveTab("overview")}
            sx={{ backgroundColor: "transparent", color: "white" }}
          >
            Overview
          </UnderlineNav.Item>
          <UnderlineNav.Item
            aria-current={activeTab === "commits" ? "page" : undefined}
            icon={GitCommitIcon}
            onClick={() => setActiveTab("commits")}
            sx={{ backgroundColor: "transparent", color: "white" }}
          >
            Commits
          </UnderlineNav.Item>
        </UnderlineNav>

        {activeTab === "overview" && repo && (
          <section className="repo-section">
            <h3>About</h3>
            <p>{repo.description || "No description provided."}</p>
            <p className="repo-muted">
              Owner: {repo.owner?.username || "Unknown"}
            </p>
            <p className="repo-muted">
              Issues: {Array.isArray(repo.issues) ? repo.issues.length : 0}
            </p>
          </section>
        )}

        {activeTab === "commits" && (
          <section className="repo-section">
            {commitsLoading ? (
              <p className="repo-muted">Loading commits...</p>
            ) : commitsError ? (
              <p role="alert" className="repo-error">
                {commitsError}
              </p>
            ) : commits.length === 0 ? (
              <p className="repo-muted">
                No commits pushed to this repository yet.
              </p>
            ) : (
              <>
                <ul className="commit-list">
                  {commits.map((commit) => {
                    const shortHash = (commit.hash || "").slice(0, 7);
                    const authorName = commit.author?.username || "unknown";
                    const files = Array.isArray(commit.files) ? commit.files : [];
                    const isExpanded = expandedCommitId === commit._id;

                    return (
                      <li key={commit._id || commit.hash} className="commit-item">
                        <div className="commit-main">
                          <div>
                            <p className="commit-message">{commit.message}</p>
                            <p className="commit-meta">
                              <span className="commit-author">{authorName}</span> committed{" "}
                              <span title={new Date(commit.date).toLocaleString()}>
                                {formatRelativeTime(commit.date)}
                              </span>
                            </p>
                          </div>
                          <div className="commit-actions">
                            <code className="commit-hash" title={commit.hash}>
                              {shortHash}
                            </code>
                            <button
                              type="button"
                              className="commit-files-btn"
                              onClick={() => toggleFiles(commit._id)}
                            >
                              {isExpanded ? "Hide files" : "Files in this commit"} ({commit.fileCount ?? files.length})
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="commit-files-panel">
                            <h4>Files in this commit</h4>
                            {files.length === 0 ? (
                              <p className="repo-muted">
                                Detailed file list was not included with this commit metadata.
                              </p>
                            ) : (
                              <ul className="commit-file-list">
                                {files.map((file) => (
                                  <li key={`${commit.hash}-${file.name}`} className="commit-file-row">
                                    <span className="commit-file-name">
                                      <FileIcon size={14} /> {file.name}
                                    </span>
                                    <code className="commit-file-hash" title={file.hash}>
                                      {(file.hash || "").slice(0, 7)}
                                    </code>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>

                <div className="pagination-controls">
                  <button
                    type="button"
                    disabled={!pagination.hasPrevPage}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <span className="repo-muted">
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} commit
                    {pagination.total === 1 ? "" : "s"})
                  </span>
                  <button
                    type="button"
                    disabled={!pagination.hasNextPage}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </>
  );
};

export default Repository;
