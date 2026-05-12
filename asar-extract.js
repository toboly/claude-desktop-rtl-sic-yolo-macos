const { exec } = require('child_process');
const [,, src, dest] = process.argv;
exec(`npx --yes --package=asar asar extract "${src}" "${dest}"`, (err, stdout, stderr) => {
    if (err) { console.error('extract error:', stderr); process.exit(1); }
    console.log('extracted');
});
