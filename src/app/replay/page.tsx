import type { Metadata } from "next";
import { Workspace } from "./workspace";

export const metadata: Metadata = { title: "Replay" };

export default function ReplayPage() {
  return <Workspace />;
}
