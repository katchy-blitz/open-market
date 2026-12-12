// Open Market and Cognizant's validation scripts need Node 22 or newer. Say so plainly instead of failing in the middle.
const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  console.error('Open Market needs Node 22 or newer. This computer has Node ' + process.versions.node + '.\nInstall the current LTS from https://nodejs.org and run this again.');
  process.exit(1);
}
