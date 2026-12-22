import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function LoadState({ error, retry }: { error: Error | null; retry: () => void }) {
  if (!error) {
    return (
      <div className="grid justify-items-center py-10 text-muted-foreground">
        <Spinner className="size-6" />
      </div>
    );
  }
  return (
    <div className="grid justify-items-center gap-3 py-10 text-center" role="alert">
      <p>{error.message}</p>
      <Button variant="outline" onClick={retry}>Try again</Button>
    </div>
  );
}
