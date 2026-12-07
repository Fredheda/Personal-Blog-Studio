export function publishedNotice(version: number, slug: string): string {
  return `Published as version ${version}. Live at /blog/${slug}.`;
}

export function unpublishedNotice(slug: string): string {
  const what = slug ? `/blog/${slug}` : "The post";
  return `Unpublished. ${what} can stay on the live site for a few seconds.`;
}
