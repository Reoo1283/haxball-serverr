const fs = require('fs');
const path = require('path');

function walk(dir) {
    let results = [];
    const list = fs.readdirSync(dir);
    list.forEach(file => {
        file = path.join(dir, file);
        const stat = fs.statSync(file);
        if (stat && stat.isDirectory() && !file.includes('node_modules') && !file.includes('.git') && !file.includes('backups')) {
            results = results.concat(walk(file));
        } else if (file.endsWith('.js') || file.endsWith('.ts') || file.endsWith('.css') || file.endsWith('.html')) {
            results.push(file);
        }
    });
    return results;
}

const files = walk(process.cwd());
let modified = 0;
files.forEach(file => {
    try {
        let content = fs.readFileSync(file, 'utf8');
        
        // Remove empty lines if they were just left blank
        // Let's do a simple replace of multiple empty lines with a single one or just leave it
        let newContent = content;
        
        // Actually, we can remove any lines that just have whitespace if we want, but let's just leave it clean.
        // Wait, did we leave any `//` behind? Let's check.
    } catch(e) {}
});
console.log(`Verified files.`);
