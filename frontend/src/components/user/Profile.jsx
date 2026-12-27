import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { UnderlineNav } from "@primer/react";
import { BookIcon } from "@primer/octicons-react";
import api from "../../api";
import Navbar from "../Navbar";
import HeatMapProfile from "./HeatMap";
import { useAuth } from "../../authContext";
import "./profile.css";

const Profile = () => {
  const navigate = useNavigate();
  const [userDetails, setUserDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activity, setActivity] = useState([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState("");
  const { setCurrentUser } = useAuth();

  useEffect(() => {
    const userId = localStorage.getItem("userId");
    let isMounted = true;

    const fetchProfileAndActivity = async () => {
      if (!userId) {
        if (isMounted) {
          setLoading(false);
          setActivityLoading(false);
        }
        return;
      }

      try {
        setLoading(true);
        setError("");
        const response = await api.get(`/userProfile/${userId}`);
        if (isMounted) {
          setUserDetails(response.data);
        }
      } catch (err) {
        if (isMounted) {
          setError(err.response?.data?.message || "Cannot fetch user details.");
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }

      try {
        setActivityLoading(true);
        setActivityError("");
        const activityRes = await api.get(`/user/${userId}/activity`);
        const rows = Array.isArray(activityRes.data?.activity)
          ? activityRes.data.activity
          : [];
        if (isMounted) {
          setActivity(rows);
        }
      } catch (err) {
        if (isMounted) {
          setActivityError(
            err.response?.data?.error || "Failed to load contribution activity."
          );
          setActivity([]);
        }
      } finally {
        if (isMounted) {
          setActivityLoading(false);
        }
      }
    };

    fetchProfileAndActivity();

    return () => {
      isMounted = false;
    };
  }, []);

  const handleLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("userId");
    setCurrentUser(null);
    navigate("/auth", { replace: true });
  };

  return (
    <>
      <Navbar />
      <UnderlineNav aria-label="Profile navigation">
        <UnderlineNav.Item
          aria-current="page"
          icon={BookIcon}
          sx={{
            backgroundColor: "transparent",
            color: "white",
            "&:hover": {
              textDecoration: "underline",
              color: "white",
            },
          }}
        >
          Overview
        </UnderlineNav.Item>
      </UnderlineNav>

      <button
        onClick={handleLogout}
        style={{ position: "fixed", bottom: "50px", right: "50px" }}
        id="logout"
      >
        Logout
      </button>

      <div className="profile-page-wrapper">
        <div className="user-profile-section">
          <div className="profile-image"></div>

          <div className="name">
            {loading ? (
              <p>Loading profile...</p>
            ) : error ? (
              <p role="alert" style={{ color: "#f85149" }}>
                {error}
              </p>
            ) : (
              <>
                <h3>{userDetails?.username || "Unknown user"}</h3>
                {userDetails?.email && <p>{userDetails.email}</p>}
              </>
            )}
          </div>
        </div>

        <div className="heat-map-section">
          <HeatMapProfile
            data={activity}
            loading={activityLoading}
            error={activityError}
          />
        </div>
      </div>
    </>
  );
};

export default Profile;
