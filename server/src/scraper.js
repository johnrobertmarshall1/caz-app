const fetch = require("node-fetch");
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "restaurants.json");
const META_FILE = path.join(DATA_DIR, "scrape-meta.json");

// Resy's public API base
const RESY_API = "https://api.resy.com";

// Resy public API key (used by their web app, publicly visible in network requests)
const RESY_API_KEY = "VbWk7s3L4KiK5fhVUbDWAIED0WVB68Kx";

const HEADERS = {
  Authorization: `ResyAPI api_key="${RESY_API_KEY}"`,
  "Content-Type": "application/json",
  Origin: "https://resy.com",
  Referer: "https://resy.com/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

// Downtown Manhattan bounding box (south of 34th street, roughly)
const DOWNTOWN_BOUNDS = {
  south: 40.7,
  north: 40.7527, // ~34th street
  west: -74.02,
  east: -73.97,
};

// Known release time patterns for popular NYC restaurants
// This serves as a fallback/supplement to scraped data
const KNOWN_RELEASE_PATTERNS = {
  // Format: "venue_name_lowercase": { days_ahead, release_time, day_of_week (optional) }
  "don angie": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "i sodi": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "via carota": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "lartusi": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "4 charles prime rib": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "tatiana by kwame onwuachi": { days_ahead: 30, release_time: "10:00", timezone: "America/New_York" },
  "dame": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "the musket room": { days_ahead: 30, release_time: "10:00", timezone: "America/New_York" },
  "claud": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "reverence": { days_ahead: 30, release_time: "12:00", timezone: "America/New_York" },
  "cote": { days_ahead: 30, release_time: "12:00", timezone: "America/New_York" },
  "atomix": { days_ahead: 30, release_time: "12:00", timezone: "America/New_York" },
  "semma": { days_ahead: 30, release_time: "10:00", timezone: "America/New_York" },
  "principe": { days_ahead: 14, release_time: "10:00", timezone: "America/New_York" },
  "bonnie's": { days_ahead: 30, release_time: "12:00", timezone: "America/New_York" },
  "ernesto's": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "another place": { days_ahead: 14, release_time: "10:00", timezone: "America/New_York" },
  "contento": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
  "laser wolf": { days_ahead: 14, release_time: "10:00", timezone: "America/New_York" },
  "fish cheeks": { days_ahead: 14, release_time: "09:00", timezone: "America/New_York" },
};

/**
 * Search for top restaurants in downtown Manhattan on Resy
 */
async function searchVenues(page = 1, perPage = 50) {
  const today = new Date().toISOString().split("T")[0];
  const url = new URL(`${RESY_API}/4/find`);
  url.searchParams.set("lat", "40.7282");
  url.searchParams.set("long", "-73.9942");
  url.searchParams.set("day", today);
  url.searchParams.set("party_size", "2");
  url.searchParams.set("location_id", "1"); // NYC

  try {
    const res = await fetch(url.toString(), { headers: HEADERS });
    if (!res.ok) {
      console.error(`Search API returned ${res.status}: ${res.statusText}`);
      const text = await res.text();
      console.error("Response:", text.substring(0, 500));
      return [];
    }
    const data = await res.json();
    const venues = data.results?.venues || [];
    return venues;
  } catch (err) {
    console.error("Error searching venues:", err.message);
    return [];
  }
}

/**
 * Get detailed info for a specific venue
 */
async function getVenueDetail(venueId) {
  const url = `${RESY_API}/3/venue?id=${venueId}&location_id=1`;
  try {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error(`Error fetching venue ${venueId}:`, err.message);
    return null;
  }
}

/**
 * Try to determine when reservations open (release time) for a venue.
 * Resy sometimes includes this in venue details or slot data.
 */
function extractReleaseInfo(venueDetail, venueName) {
  let releaseInfo = {
    days_ahead: null,
    release_time: null,
    release_day_of_week: null,
    timezone: "America/New_York",
    source: "unknown",
  };

  // Check if Resy provides booking window info
  if (venueDetail) {
    const config = venueDetail.config || {};
    const reservation = config.reservation || {};

    // Some venues expose their booking window
    if (reservation.booking_window) {
      releaseInfo.days_ahead = reservation.booking_window;
      releaseInfo.source = "resy_api";
    }

    // Check for release schedule in various locations
    if (config.release_schedule) {
      const schedule = config.release_schedule;
      if (schedule.time) releaseInfo.release_time = schedule.time;
      if (schedule.day_of_week) releaseInfo.release_day_of_week = schedule.day_of_week;
      releaseInfo.source = "resy_api";
    }

    // Check the about/description for release time hints
    const about = venueDetail.about?.body_text || venueDetail.about?.about || "";
    const releaseMatch = about.match(
      /reservations?\s+(?:are\s+)?(?:released?|open|available|drop)\s+(\d+)\s+days?\s+(?:in\s+advance|ahead|before|out)/i
    );
    if (releaseMatch) {
      releaseInfo.days_ahead = parseInt(releaseMatch[1]);
      releaseInfo.source = "venue_description";
    }

    const timeMatch = about.match(
      /(?:released?|open|available|drop)\s+(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+(?:ET|EST|EDT)?/i
    );
    if (timeMatch) {
      releaseInfo.release_time = normalizeTime(timeMatch[1]);
      releaseInfo.source = "venue_description";
    }
  }

  // Fall back to known patterns
  const nameKey = venueName.toLowerCase().trim();
  if (KNOWN_RELEASE_PATTERNS[nameKey]) {
    const known = KNOWN_RELEASE_PATTERNS[nameKey];
    if (!releaseInfo.days_ahead) releaseInfo.days_ahead = known.days_ahead;
    if (!releaseInfo.release_time) releaseInfo.release_time = known.release_time;
    if (releaseInfo.source === "unknown") releaseInfo.source = "known_pattern";
  }

  // Default assumptions if we still don't know
  if (!releaseInfo.days_ahead) {
    releaseInfo.days_ahead = 14; // Most common for NYC restaurants
    if (releaseInfo.source === "unknown") releaseInfo.source = "default";
  }
  if (!releaseInfo.release_time) {
    releaseInfo.release_time = "09:00"; // Most common release time
    if (releaseInfo.source === "unknown") releaseInfo.source = "default";
  }

  return releaseInfo;
}

function normalizeTime(timeStr) {
  timeStr = timeStr.trim().toLowerCase();
  const match = timeStr.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (!match) return "09:00";

  let hours = parseInt(match[1]);
  const minutes = match[2] || "00";
  const period = match[3];

  if (period === "pm" && hours < 12) hours += 12;
  if (period === "am" && hours === 12) hours = 0;

  return `${hours.toString().padStart(2, "0")}:${minutes}`;
}

/**
 * Check if a venue is in downtown Manhattan (south of 34th st)
 */
function isDowntown(lat, lng) {
  if (!lat || !lng) return false;
  return (
    lat >= DOWNTOWN_BOUNDS.south &&
    lat <= DOWNTOWN_BOUNDS.north &&
    lng >= DOWNTOWN_BOUNDS.west &&
    lng <= DOWNTOWN_BOUNDS.east
  );
}

/**
 * Compute the next release datetime for a restaurant
 */
function computeNextRelease(releaseInfo) {
  const now = new Date();
  const [hours, minutes] = releaseInfo.release_time.split(":").map(Number);

  // Next release is today at release_time if we haven't passed it yet
  const todayRelease = new Date(now);
  todayRelease.setHours(hours, minutes, 0, 0);

  if (todayRelease > now) {
    return todayRelease.toISOString();
  }

  // Otherwise, tomorrow at release_time
  const tomorrowRelease = new Date(now);
  tomorrowRelease.setDate(tomorrowRelease.getDate() + 1);
  tomorrowRelease.setHours(hours, minutes, 0, 0);
  return tomorrowRelease.toISOString();
}

/**
 * Map a venue from the Resy search API to our internal format
 */
function mapVenue(venue) {
  const v = venue.venue || venue;
  return {
    id: v.id?.resy || v.id,
    name: v.name,
    neighborhood: v.location?.neighborhood || v.neighborhood || "Downtown Manhattan",
    cuisine: v.cuisine?.join(", ") || v.type || "American",
    price_range: v.price_range || v.price_range_id || 2,
    rating: v.rating || v.score || null,
    address: v.location?.street_1 || v.address_1 || "",
    lat: v.location?.latitude || v.lat || null,
    lng: v.location?.longitude || v.lng || null,
    resy_url: v.url_slug ? `https://resy.com/cities/ny/${v.url_slug}` : null,
    images: v.images ? (Array.isArray(v.images) ? v.images[0] : v.images) : null,
  };
}

/**
 * Main scrape function
 */
async function scrape() {
  console.log("Starting Resy scrape for downtown Manhattan...");
  console.log(`Time: ${new Date().toISOString()}`);

  // Search for venues
  const rawVenues = await searchVenues();
  console.log(`Found ${rawVenues.length} total venues from search`);

  // Map and filter to downtown
  let venues = rawVenues.map(mapVenue).filter((v) => {
    // If we have coordinates, check them
    if (v.lat && v.lng) return isDowntown(v.lat, v.lng);
    // If no coordinates, include it (better to have false positives)
    return true;
  });

  console.log(`${venues.length} venues in downtown Manhattan area`);

  // Limit to top 100
  venues = venues.slice(0, 100);

  // Fetch details and release times for each venue
  console.log("Fetching venue details and release times...");
  const restaurants = [];

  for (let i = 0; i < venues.length; i++) {
    const venue = venues[i];
    console.log(`  [${i + 1}/${venues.length}] ${venue.name}`);

    let detail = null;
    if (venue.id) {
      detail = await getVenueDetail(venue.id);
      // Be polite - don't hammer the API
      await new Promise((r) => setTimeout(r, 200));
    }

    const releaseInfo = extractReleaseInfo(detail, venue.name);
    const nextRelease = computeNextRelease(releaseInfo);

    restaurants.push({
      ...venue,
      release: releaseInfo,
      next_release: nextRelease,
      detail_fetched: !!detail,
    });
  }

  // Sort by next release time
  restaurants.sort((a, b) => new Date(a.next_release) - new Date(b.next_release));

  // Save data
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  fs.writeFileSync(DATA_FILE, JSON.stringify(restaurants, null, 2));
  fs.writeFileSync(
    META_FILE,
    JSON.stringify(
      {
        last_scrape: new Date().toISOString(),
        total_venues_found: rawVenues.length,
        downtown_venues: venues.length,
        restaurants_saved: restaurants.length,
      },
      null,
      2
    )
  );

  console.log(`\nScrape complete! ${restaurants.length} restaurants saved.`);
  console.log(`Data file: ${DATA_FILE}`);
  return restaurants;
}

// Run if called directly
if (require.main === module) {
  scrape().catch(console.error);
}

module.exports = { scrape, searchVenues, getVenueDetail };
