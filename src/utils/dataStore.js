const fs = require('node:fs');

function ensureDataFile(filePath, initialData) {
  const dir = require('node:path').dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(initialData, null, 2), 'utf8');
  }
}

function loadJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return {};
    }
    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content || '{}');
  } catch (error) {
    console.error(`Failed to load JSON from ${filePath}:`, error);
    return {};
  }
}

function saveJson(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (error) {
    console.error(`Failed to save JSON to ${filePath}:`, error);
  }
}

module.exports = { ensureDataFile, loadJson, saveJson };