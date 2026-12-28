import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../authContext";
import logo from "../assets/github-mark-white.svg";
import "./navbar.css";

const Navbar = () => {
  const { setCurrentUser } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("userId");
    setCurrentUser(null);
    navigate("/auth", { replace: true });
  };

  return (
    <nav className="app-nav">
      <Link to="/" className="nav-brand">
        <img src={logo} alt="Version Control System Logo" />
        <span>VCS</span>
      </Link>
      <div className="nav-links">
        <Link to="/">Dashboard</Link>
        <Link to="/create" className="nav-cta">
          + New Repository
        </Link>
        <Link to="/profile">Profile</Link>
        <button type="button" className="nav-logout" onClick={handleLogout}>
          Logout
        </button>
      </div>
    </nav>
  );
};

export default Navbar;
