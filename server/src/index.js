const express = require("express");
const cors = require("cors");
const cron = require("node-cron");
const fs = require("fs");
const path = require("path");
const { scrape } = require("./scraper");

const app = express();
const PORT = 3001;

const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "restaurants.json");
const META_FILE = path.join(DATA_DIR, "scrape-meta.json");

app.use(cors());
app.use(express.json());

/**
 * Load restaurants from disk
 */
function loadRestaurants() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
    }
  } catch (err) {
    console.error("Error loading restaurants:", err.message);
  }
  return [];
}

function loadMeta() {
  try {
    if (fs.existsSync(META_FILE)) {
      return JSON.parse(fs.readFileSync(META_FILE, "utf-8"));
    }
  } catch (err) {
    console.error("Error loading meta:", err.message);
  }
  return { last_scrape: null };
}

/**
 * Recompute next release times (they change as time passes)
 */
function refreshReleaseTimes(restaurants) {
  const now = new Date();
  return restaurants.map((r) => {
    const [hours, minutes] = (r.release?.release_time || "09:00").split(":").map(Number);

    const todayRelease = new Date(now);
    todayRelease.setHours(hours, minutes, 0, 0);

    if (todayRelease > now) {
      r.next_release = todayRelease.toISOString();
    } else {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(hours, minutes, 0, 0);
      r.next_release = tomorrow.toISOString();
    }
    return r;
  });
}

// --- API Routes ---

// Get all restaurants with optional filtering
app.get("/api/restaurants", (req, res) => {
  let restaurants = loadRestaurants();
  restaurants = refreshReleaseTimes(restaurants);

  const { cuisine, neighborhood, price, sort, search } = req.query;

  // Filter by cuisine
  if (cuisine) {
    const c = cuisine.toLowerCase();
    restaurants = restaurants.filter(
      (r) => r.cuisine && r.cuisine.toLowerCase().includes(c)
    );
  }

  // Filter by neighborhood
  if (neighborhood) {
    const n = neighborhood.toLowerCase();
    restaurants = restaurants.filter(
      (r) => r.neighborhood && r.neighborhood.toLowerCase().includes(n)
    );
  }

  // Filter by price range
  if (price) {
    const p = parseInt(price);
    restaurants = restaurants.filter((r) => r.price_range === p);
  }

  // Search by name
  if (search) {
    const s = search.toLowerCase();
    restaurants = restaurants.filter(
      (r) =>
        r.name.toLowerCase().includes(s) ||
        (r.cuisine && r.cuisine.toLowerCase().includes(s)) ||
        (r.neighborhood && r.neighborhood.toLowerCase().includes(s))
    );
  }

  // Sort
  switch (sort) {
    case "name":
      restaurants.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case "price_asc":
      restaurants.sort((a, b) => (a.price_range || 0) - (b.price_range || 0));
      break;
    case "price_desc":
      restaurants.sort((a, b) => (b.price_range || 0) - (a.price_range || 0));
      break;
    case "release_time":
    default:
      restaurants.sort((a, b) => new Date(a.next_release) - new Date(b.next_release));
      break;
  }

  res.json({
    count: restaurants.length,
    restaurants,
  });
});

// Get a single restaurant
app.get("/api/restaurants/:id", (req, res) => {
  const restaurants = loadRestaurants();
  const restaurant = restaurants.find((r) => String(r.id) === req.params.id);
  if (!restaurant) {
    return res.status(404).json({ error: "Restaurant not found" });
  }
  res.json(restaurant);
});

// Get scrape metadata
app.get("/api/meta", (req, res) => {
  res.json(loadMeta());
});

// Get all unique cuisines for filter dropdown
app.get("/api/cuisines", (req, res) => {
  const restaurants = loadRestaurants();
  const cuisines = new Set();
  restaurants.forEach((r) => {
    if (r.cuisine) {
      r.cuisine.split(",").forEach((c) => cuisines.add(c.trim()));
    }
  });
  res.json([...cuisines].sort());
});

// Get all unique neighborhoods for filter dropdown
app.get("/api/neighborhoods", (req, res) => {
  const restaurants = loadRestaurants();
  const neighborhoods = new Set();
  restaurants.forEach((r) => {
    if (r.neighborhood) neighborhoods.add(r.neighborhood);
  });
  res.json([...neighborhoods].sort());
});

// Trigger a manual scrape
app.post("/api/scrape", async (req, res) => {
  try {
    console.log("Manual scrape triggered...");
    const restaurants = await scrape();
    res.json({
      success: true,
      count: restaurants.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Scrape error:", err);
    res.status(500).json({ error: "Scrape failed", message: err.message });
  }
});

// Generate ICS calendar file for a restaurant's release schedule
app.get("/api/calendar/:id", (req, res) => {
  const restaurants = loadRestaurants();
  const restaurant = restaurants.find((r) => String(r.id) === req.params.id);
  if (!restaurant) {
    return res.status(404).json({ error: "Restaurant not found" });
  }

  const icsEvents = generateICSEvents(restaurant);
  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${restaurant.name.replace(/[^a-z0-9]/gi, "_")}_releases.ics"`
  );
  res.send(icsEvents);
});

// Generate ICS for all restaurants
app.get("/api/calendar", (req, res) => {
  const restaurants = loadRestaurants();
  const ics = generateICSAll(restaurants);
  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="resy_releases.ics"'
  );
  res.send(ics);
});

/**
 * Generate ICS calendar events for the next 30 days of releases
 */
function generateICSEvents(restaurant) {
  const events = [];
  const releaseTime = restaurant.release?.release_time || "09:00";
  const [hours, minutes] = releaseTime.split(":").map(Number);

  // Generate events for next 30 days
  for (let i = 0; i < 30; i++) {
    const date = new Date();
    date.setDate(date.getDate() + i);
    date.setHours(hours, minutes, 0, 0);

    const endDate = new Date(date);
    endDate.setMinutes(endDate.getMinutes() + 15);

    events.push(formatICSEvent({
      uid: `${restaurant.id}-${i}@cazapp`,
      summary: `${restaurant.name} - Resy Release`,
      description: `Reservations for ${restaurant.name} open now!\\nBook at: ${restaurant.resy_url || "https://resy.com"}\\nRelease window: ${restaurant.release?.days_ahead || "?"} days ahead`,
      start: date,
      end: endDate,
      alarm: 5, // 5 min reminder
    }));
  }

  return wrapICS(events.join("\n"));
}

function generateICSAll(restaurants) {
  const events = [];

  restaurants.forEach((restaurant) => {
    const releaseTime = restaurant.release?.release_time || "09:00";
    const [hours, minutes] = releaseTime.split(":").map(Number);

    // Just generate tomorrow's release for the combined calendar
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(hours, minutes, 0, 0);

    const endDate = new Date(date);
    endDate.setMinutes(endDate.getMinutes() + 15);

    events.push(formatICSEvent({
      uid: `${restaurant.id}-all@cazapp`,
      summary: `${restaurant.name} - Resy Release`,
      description: `Reservations open at ${releaseTime} ET\\n${restaurant.resy_url || ""}`,
      start: date,
      end: endDate,
      alarm: 5,
    }));
  });

  return wrapICS(events.join("\n"));
}

function formatICSEvent({ uid, summary, description, start, end, alarm }) {
  const fmt = (d) =>
    d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

  let event = `BEGIN:VEVENT
UID:${uid}
DTSTART:${fmt(start)}
DTEND:${fmt(end)}
SUMMARY:${summary}
DESCRIPTION:${description}
STATUS:CONFIRMED`;

  if (alarm) {
    event += `
BEGIN:VALARM
TRIGGER:-PT${alarm}M
ACTION:DISPLAY
DESCRIPTION:${summary} in ${alarm} minutes
END:VALARM`;
  }

  event += "\nEND:VEVENT";
  return event;
}

function wrapICS(events) {
  return `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Caz App//Resy Release Tracker//EN
CALSCALE:GREGORIAN
METHOD:PUBLISH
X-WR-CALNAME:Resy Release Times
X-WR-TIMEZONE:America/New_York
${events}
END:VCALENDAR`;
}

// --- Schedule daily scrape ---
// Run at 3:00 AM ET every day
cron.schedule("0 3 * * *", async () => {
  console.log("Running scheduled daily scrape...");
  try {
    await scrape();
    console.log("Scheduled scrape complete.");
  } catch (err) {
    console.error("Scheduled scrape failed:", err);
  }
});

// --- Start server ---
app.listen(PORT, () => {
  console.log(`Caz App server running on http://localhost:${PORT}`);
  console.log(`API: http://localhost:${PORT}/api/restaurants`);

  // Check if we have data, if not run initial scrape
  if (!fs.existsSync(DATA_FILE)) {
    console.log("No data found. To scrape Resy, run: npm run scrape");
    console.log(`Or POST to http://localhost:${PORT}/api/scrape`);
    // Load seed data if available
    const seedFile = path.join(DATA_DIR, "seed.json");
    if (fs.existsSync(seedFile)) {
      console.log("Loading seed data...");
      const seed = fs.readFileSync(seedFile, "utf-8");
      fs.writeFileSync(DATA_FILE, seed);
      console.log("Seed data loaded.");
    }
  } else {
    const meta = loadMeta();
    console.log(`Last scrape: ${meta.last_scrape || "unknown"}`);
  }
});
