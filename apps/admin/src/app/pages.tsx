import { isRouteErrorResponse, useRouteError } from 'react-router';
import { ButtonLink, Button } from '../ui/button.tsx';

function Centered({ code, title, text, action }: { code: string; title: string; text: string; action: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-20 text-center">
      <p className="font-serif text-5xl font-semibold text-ink-3">{code}</p>
      <h1 className="mt-4 text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-[13px] text-ink-2">{text}</p>
      <div className="mt-6">{action}</div>
    </div>
  );
}

export function Forbidden() {
  return <Centered code="403" title="You don't have access to this" text="Ask the store owner to give you access to this area." action={<ButtonLink to="/" variant="outline">Back to start</ButtonLink>} />;
}

export function NotFound() {
  return <Centered code="404" title="Page not found" text="The page may have moved, or the link is wrong." action={<ButtonLink to="/" variant="outline">Back to start</ButtonLink>} />;
}

export function RouteError() {
  const e = useRouteError();
  if (isRouteErrorResponse(e) && e.status === 404) return <NotFound />;
  // a new deployment replaced the chunk this tab was about to load
  const chunk = e instanceof Error && /dynamically imported module|Importing a module script failed|Failed to fetch/.test(e.message);
  return (
    <Centered
      code="!"
      title={chunk ? 'A new version of the dashboard is available' : 'Something went wrong'}
      text={chunk ? 'Reload to continue.' : 'Reload the page. If this keeps happening, tell the store owner what you were doing.'}
      action={<Button onClick={() => window.location.reload()}>Reload</Button>}
    />
  );
}
