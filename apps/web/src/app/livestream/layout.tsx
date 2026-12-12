import { MediaWorkspaceLayout } from "@/components/shared/MediaWorkspaceLayout";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <MediaWorkspaceLayout title="Livestream">{children}</MediaWorkspaceLayout>;
}
