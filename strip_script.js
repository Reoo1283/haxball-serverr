const strip = require('strip-comments');
const fs = require('fs');
const path = require('path');

function walk(dir) {
    let results = [];
    const list = fs.readdirSync(dir);
    list.forEach(file => {
        file = path.join(dir, file);
        const stat = fs.statSync(file);
        if (stat && stat.isDirectory() && !file.includes('node_modules') && !file.includes('.git')) {
            results = results.concat(walk(file));
        } else if (file.endsWith('.js') || file.endsWith('.ts')) {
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
        let newContent = strip(content, { keepProtected: false });
        
        
        
        if (content !== newContent) {
            fs.writeFileSync(file, newContent, 'utf8');
            modified++;
        }
    } catch(e) {}
});
console.log(`Modified ${modified} files.`);
