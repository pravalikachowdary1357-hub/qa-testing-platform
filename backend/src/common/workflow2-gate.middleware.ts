import type { NextFunction, Request, Response } from 'express';

// Workflow 2 switch (backend half). Test Targets, Credentials, the Execution Center API and
// the worker gateway only exist when WORKFLOW2_ENABLED=true. Off (the default)
// they answer 404, exactly as if the routes had never been added, so Workflow 1
// is unchanged until Workflow 2 is approved.
const WORKFLOW2_PATHS = /^\/(targets|executions|worker|credentials)(\/|$)/;

export function workflow2Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WORKFLOW2_ENABLED === 'true';
}

export function workflow2Gate(env: NodeJS.ProcessEnv = process.env) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (workflow2Enabled(env) || !WORKFLOW2_PATHS.test(req.path)) {
      next();
      return;
    }
    res.status(404).json({ statusCode: 404, message: 'Not Found', error: 'Not Found' });
  };
}
