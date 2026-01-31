const fs = require('fs');
const path = require('path');

// --- Tier definitions (case-insensitive matching) ---

const tier1 = new Map([
  ['don angie', 97],
  ['carbone', 99],
  ['i sodi', 95],
  ['via carota', 96],
  ['tatiana by kwame onwuachi', 94],
  ['4 charles prime rib', 93],
  ['atomix', 98],
  ['torrisi', 96],
  ['eleven madison park', 100],
  ['le coucou', 93],
  ['cote', 92],
  ['dame', 91],
  ["zz's clam bar", 95],
  ['sushi nakazawa', 92],
  ['momofuku ko', 91],
  ['lilia', 94],
  ['crown shy', 90],
  ['dhamaka', 90],
]);

const tier2 = new Map([
  ["l'artusi", 86],
  ['the musket room', 80],
  ['semma', 79],
  ["bonnie's", 78],
  ["ernesto's", 77],
  ['laser wolf', 82],
  ['frenchette', 85],
  ['gramercy tavern', 87],
  ['contra', 79],
  ['rezdora', 84],
  ['blue hill', 88],
  ["raoul's", 83],
  ['balthazar', 89],
  ['locanda verde', 82],
  ['estela', 80],
  ['minetta tavern', 84],
  ['babbo', 83],
  ['rubirosa', 81],
  ['bar pisellino', 78],
  ['nami nori', 77],
  ['redfarm', 80],
  ["sadelle's", 79],
  ['wildair', 76],
  ['gage & tollner', 81],
  ['reverence', 76],
  ['ci siamo', 80],
  ['claud', 75],
  ['oxomoco', 79],
  ['fish cheeks', 78],
  ['the four horsemen', 82],
  ['shukette', 77],
  ['misi', 78],
]);

const tier3 = new Map([
  ['principe', 62],
  ['thai diner', 63],
  ['jeju noodle bar', 64],
  ['wenwen', 58],
  ['forsythia', 60],
  ['le rock', 65],
  ['libertine', 57],
  ['llama inn', 63],
  ['superiority burger', 66],
  ['buvette', 68],
  ["jack's wife freda", 67],
  ['the dutch', 66],
  ['aquagrill', 62],
  ["emilio's ballato", 64],
  ['la esquina', 63],
  ['momofuku noodle bar', 65],
  ['momofuku ssam bar', 64],
  ['ippudo', 66],
  ['gotham', 61],
  ['the odeon', 65],
  ['cafe cluny', 60],
  ['waverly inn', 63],
  ["mary's fish camp", 62],
  ['olio e piu', 59],
  ["rosemary's", 58],
  ['en japanese brasserie', 57],
  ['cafe gitane', 60],
  ['peasant', 55],
]);

// --- Read seed.json ---
const seedPath = path.join(__dirname, '..', 'data', 'seed.json');
console.log(`Reading: ${seedPath}`);

const data = JSON.parse(fs.readFileSync(seedPath, 'utf-8'));
console.log(`Total restaurants: ${data.length}`);

// --- Assign popularity ---
const stats = { tier1: 0, tier2: 0, tier3: 0, tier4: 0 };

for (const restaurant of data) {
  const nameLower = restaurant.name.toLowerCase();

  // Handle special characters: "Cafe Cluny" vs "Café Cluny", "Cafe Gitane" vs "Café Gitane"
  const nameNormalized = nameLower
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (tier1.has(nameLower)) {
    restaurant.popularity = tier1.get(nameLower);
    stats.tier1++;
  } else if (tier2.has(nameLower)) {
    restaurant.popularity = tier2.get(nameLower);
    stats.tier2++;
  } else if (tier3.has(nameLower)) {
    restaurant.popularity = tier3.get(nameLower);
    stats.tier3++;
  } else if (tier1.has(nameNormalized)) {
    restaurant.popularity = tier1.get(nameNormalized);
    stats.tier1++;
  } else if (tier2.has(nameNormalized)) {
    restaurant.popularity = tier2.get(nameNormalized);
    stats.tier2++;
  } else if (tier3.has(nameNormalized)) {
    restaurant.popularity = tier3.get(nameNormalized);
    stats.tier3++;
  } else {
    // Tier 4: calculate from rating
    const rating = restaurant.rating || 4.0;
    const raw = 35 + Math.round((rating - 3.5) / 1.5 * 19);
    restaurant.popularity = Math.max(35, Math.min(54, raw));
    stats.tier4++;
  }
}

// --- Write back ---
fs.writeFileSync(seedPath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
console.log(`\nWrote updated seed.json with popularity field.`);

// --- Summary ---
console.log('\n--- Popularity Summary ---');
console.log(`Tier 1 (90-100, hardest to book):  ${stats.tier1} restaurants`);
console.log(`Tier 2 (75-89, very popular):       ${stats.tier2} restaurants`);
console.log(`Tier 3 (55-74, popular/well-known): ${stats.tier3} restaurants`);
console.log(`Tier 4 (35-54, known/regular):      ${stats.tier4} restaurants`);
console.log(`Total:                              ${stats.tier1 + stats.tier2 + stats.tier3 + stats.tier4} restaurants`);

// Show some examples from each tier
console.log('\n--- Sample Assignments ---');
const tiers = [
  { label: 'Tier 1', min: 90, max: 100 },
  { label: 'Tier 2', min: 75, max: 89 },
  { label: 'Tier 3', min: 55, max: 74 },
  { label: 'Tier 4', min: 35, max: 54 },
];

for (const tier of tiers) {
  const examples = data
    .filter(r => r.popularity >= tier.min && r.popularity <= tier.max)
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, 5);
  console.log(`\n${tier.label}:`);
  for (const r of examples) {
    console.log(`  ${r.name}: ${r.popularity}`);
  }
}
