import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

export const SPEC_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../openapi.yaml');
export const docsRouter = Router();
docsRouter.get('/openapi.json', (_req, res) => { res.json(YAML.parse(fs.readFileSync(SPEC_PATH, 'utf8'))); });
docsRouter.use('/', swaggerUi.serve, (req: any, res: any, next: any) => swaggerUi.setup(YAML.parse(fs.readFileSync(SPEC_PATH, 'utf8')))(req, res, next));
