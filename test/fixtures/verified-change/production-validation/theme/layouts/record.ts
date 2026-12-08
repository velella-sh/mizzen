export default ({ page }: { page: { title: string; html: string } }) =>
  `<!doctype html>\n<html lang="en">\n<head><title>${page.title}</title></head>\n<body>${page.html}</body>\n</html>\n`;
