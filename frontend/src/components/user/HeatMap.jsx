import React, { useMemo, useState } from "react";
import HeatMap from "@uiw/react-heat-map";

const getPanelColors = (maxCount) => {
  if (!maxCount || maxCount <= 0) {
    return { 0: "#161b22" };
  }

  const colors = { 0: "#161b22" };
  const shades = ["#0e4429", "#006d32", "#26a641", "#39d353"];
  const steps = Math.min(maxCount, shades.length);

  for (let i = 1; i <= steps; i++) {
    const threshold = Math.max(1, Math.ceil((i / steps) * maxCount));
    colors[threshold] = shades[i - 1];
  }

  return colors;
};

const formatDateForHeatMap = (isoDate) => {
  if (!isoDate) return "";
  return isoDate.replace(/-/g, "/");
};

const HeatMapProfile = ({ data = [], loading = false, error = "" }) => {
  const [tooltip, setTooltip] = useState(null);

  const normalizedData = useMemo(() => {
    if (!Array.isArray(data)) return [];
    return data
      .filter((item) => item && item.date)
      .map((item) => ({
        date: formatDateForHeatMap(item.date),
        rawDate: item.date,
        count: Number(item.count) || 0,
      }));
  }, [data]);

  const totalCount = useMemo(
    () => normalizedData.reduce((sum, d) => sum + d.count, 0),
    [normalizedData]
  );

  const maxCount = useMemo(() => {
    if (normalizedData.length === 0) return 0;
    return Math.max(...normalizedData.map((d) => d.count));
  }, [normalizedData]);

  const panelColors = useMemo(() => getPanelColors(maxCount), [maxCount]);

  const startDate = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    return d;
  }, []);

  const endDate = useMemo(() => new Date(), []);

  return (
    <div style={{ position: "relative" }}>
      <h4>
        Recent Contributions
        {!loading && !error && totalCount > 0 && (
          <span style={{ color: "#8b949e", fontWeight: 400, marginLeft: 8, fontSize: "0.9rem" }}>
            ({totalCount} commit{totalCount === 1 ? "" : "s"} in the last 12 months)
          </span>
        )}
      </h4>

      {loading ? (
        <p style={{ color: "#8b949e" }}>Loading contribution activity...</p>
      ) : error ? (
        <p role="alert" style={{ color: "#f85149" }}>
          {error}
        </p>
      ) : normalizedData.length === 0 || totalCount === 0 ? (
        <p style={{ color: "#8b949e" }}>
          No contribution activity recorded in the last 12 months.
        </p>
      ) : (
        <>
          <HeatMap
            className="HeatMapProfile"
            style={{ maxWidth: "740px", height: "160px", color: "#c9d1d9" }}
            value={normalizedData}
            weekLabels={["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]}
            startDate={startDate}
            endDate={endDate}
            rectSize={12}
            space={3}
            rectProps={{
              rx: 2,
            }}
            panelColors={panelColors}
            rectRender={(props, cell) => {
              const count = cell.count || 0;
              const dateLabel = cell.date ? cell.date.replace(/\//g, "-") : "";
              const label = `${dateLabel}: ${count} commit${count === 1 ? "" : "s"}`;

              return (
                <rect
                  {...props}
                  onMouseEnter={() => setTooltip({ label })}
                  onMouseLeave={() => setTooltip(null)}
                >
                  <title>{label}</title>
                </rect>
              );
            }}
          />
          <div
            style={{
              minHeight: "20px",
              fontSize: "0.85rem",
              color: "#8b949e",
              marginTop: "6px",
            }}
          >
            {tooltip ? tooltip.label : "Hover a square to inspect daily commit counts."}
          </div>
        </>
      )}
    </div>
  );
};

export default HeatMapProfile;
