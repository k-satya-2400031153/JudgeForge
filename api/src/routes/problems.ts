import { Router } from 'express';
import type { Store } from '../db/store';

export function problemsRouter(store: Store): Router {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      res.json(await store.listProblems());
    } catch (err) {
      next(err);
    }
  });

  router.get('/:slug', async (req, res, next) => {
    try {
      const problem = await store.getProblemBySlug(req.params.slug);
      if (!problem) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found' });
        return;
      }
      // Store only returns visible test cases; hidden ones never leave the database.
      res.json(problem);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
