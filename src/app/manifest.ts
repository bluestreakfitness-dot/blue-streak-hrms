import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Blue Streak HRMS",
    short_name: "Blue Streak",
    description: "Attendance, people and payroll for Blue Streak Fitness",
    start_url: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#2459e8",
    icons: [
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icons/icon-maskable.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" },
    ],
  };
}
