const { exec } = require('child_process');
const [,, src, dest] = process.argv;
exec(`npx --yes --package=asar asar pack "${src}" "${dest}"`, (err, stdout, stderr) => {
    if (err) { console.error('pack error:', stderr); process.exit(1); }
    console.log('packed');
});
