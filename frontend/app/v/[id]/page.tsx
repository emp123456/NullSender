import Header from "@/components/Header";
import DownloadCard from "@/components/DownloadCard";

export default function DownloadPage({
  params,
}: {
  params: { id: string };
}) {
  return (
    <>
      <Header />
      <main className="flex flex-1 flex-col items-center justify-center pb-16 pt-8">
        <DownloadCard id={params.id} />
      </main>
    </>
  );
}
