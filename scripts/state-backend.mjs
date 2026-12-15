import {DiagnosticError} from './diagnostics.mjs';

// Fail closed on missing, malformed, or public-access configuration.
export async function verifyPrivateState(bucketUrl, request) {
  const managed = await request(
    bucketUrl + '/domains/managed',
    'read state bucket managed domain',
  );
  if (managed?.success !== true || managed.result?.enabled !== false) {
    throw new DiagnosticError(
      'State bucket managed public access is enabled or unverified; reconcile before Terraform',
    );
  }
  const custom = await request(
    bucketUrl + '/domains/custom',
    'list state bucket custom domains',
  );
  if (
    custom?.success !== true ||
    !Array.isArray(custom.result?.domains) ||
    custom.result.domains.length !== 0
  ) {
    throw new DiagnosticError(
      'State bucket custom domains exist or are unverified; reconcile before Terraform',
    );
  }
}
