import React from "react";
import { Link } from "react-router-dom";
import logo from "../assets/github-mark-white.svg";
import "./navbar.css";

const Navbar = () => {
  return (
    <nav>
      <Link to="/">
        <div>
          <img src={logo} alt="Version Control System Logo" />
          <h3>VCS</h3>
        </div>
      </Link>
      <div>
        <Link to="/profile">
          <p>Profile</p>
        </Link>
      </div>
    </nav>
  );
};

export default Navbar;
