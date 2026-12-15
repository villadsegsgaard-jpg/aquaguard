import { useEffect, useRef } from "react";
import {
  Chart,
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
} from "chart.js";

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend
);

const BASE_OPTIONS = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { labels: { color: "#888888", font: { size: 11 } } },
    tooltip: { backgroundColor: "#1a1a1a", borderColor: "rgba(255,255,255,0.08)", borderWidth: 1 },
  },
  scales: {
    x: { ticks: { color: "#888888", font: { size: 10 } }, grid: { color: "rgba(255,255,255,0.05)" } },
    y: { ticks: { color: "#888888", font: { size: 10 } }, grid: { color: "rgba(255,255,255,0.05)" } },
  },
};

// Generic Chart.js wrapper: creates the Chart instance once, updates its
// data/options in place on prop changes, and always destroys it on unmount
// (Chart.js instances leak canvases otherwise).
export default function ChartPanel({ type, data, options, height = 220 }) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    if (!canvasRef.current) return undefined;
    chartRef.current = new Chart(canvasRef.current, {
      type,
      data,
      options: { ...BASE_OPTIONS, ...options },
    });
    return () => chartRef.current?.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.data = data;
    chart.options = { ...BASE_OPTIONS, ...options };
    chart.update();
  }, [data, options]);

  return (
    <div style={{ height, position: "relative" }}>
      <canvas ref={canvasRef} />
    </div>
  );
}
