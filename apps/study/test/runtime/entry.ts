/** The Study Worker for the runtime test: the real fetch handling, with the test's Access key. */
import {createLocalJWKSet, type JWK} from 'jose';
import {createWorker, type Env} from '../../src/worker.ts';

export default {
  fetch(request: Request, env: Env & {TEST_JWK: string}) {
    const keys = createLocalJWKSet({keys: [JSON.parse(env.TEST_JWK) as JWK]});
    return createWorker({keys}).fetch(request, env);
  },
};
