import type { ReactNode } from "react";
import { cn } from "cn";
import { ArrowLeftIcon } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

/** Title bar, content, and actions pinned to the bottom. Phone width unless `wide`, which grows on desktop. */
export function Screen(props: {
  wide?: boolean;
  title?: ReactNode;
  back?: string;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn("mx-auto flex min-h-dvh max-w-lg flex-col", props.wide && "md:max-w-4xl")}>
      {props.title && (
        <header className="flex min-h-16 items-center gap-1 px-4 py-2">
          {props.back && (
            <Button asChild variant="ghost" size="icon" className="-ml-3">
              <Link to={props.back} aria-label="Back">
                <ArrowLeftIcon className="size-5" />
              </Link>
            </Button>
          )}
          <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">{props.title}</h1>
          {props.action}
        </header>
      )}
      <main className="flex flex-1 flex-col gap-4 px-4 pt-1 pb-6">{props.children}</main>
      {props.footer && (
        <footer className="sticky bottom-0 grid gap-2 border-t bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {props.footer}
        </footer>
      )}
    </div>
  );
}
