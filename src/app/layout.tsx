import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({ variable: "--font-jakarta", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Blue Streak HRMS", template: "%s · Blue Streak HRMS" },
  description: "Attendance, people and payroll for Blue Streak Fitness",
  applicationName: "Blue Streak HRMS",
  appleWebApp: { capable: true, title: "Blue Streak", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#2459e8",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-IN" className={`${jakarta.variable} h-full`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
