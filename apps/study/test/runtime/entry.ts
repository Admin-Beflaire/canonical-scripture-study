/** The Study Worker for the runtime test: the real fetch handling and bundled guidance, with the test's Access key. */
import {createLocalJWKSet, type JWK} from 'jose';
import {GUIDANCE} from '../../src/guidance-files.ts';
import {createWorker, type Env} from '../../src/worker.ts';

export default {
  fetch(request: Request, env: Env & {TEST_JWK: string}) {
    const keys = createLocalJWKSet({keys: [JSON.parse(env.TEST_JWK) as JWK]});
    return createWorker(GUIDANCE, {keys}).fetch(request, env);
  },
};
