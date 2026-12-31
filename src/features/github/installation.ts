// Only accept the public app slug. Never send a repository name, workspace
// identifier or OAuth credential when opening the installation picker.
export function githubInstallationUrl(slug: string | undefined) {
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,99}$/i.test(slug)) return null;
  return `https://github.com/apps/${slug}/installations/new`;
}
