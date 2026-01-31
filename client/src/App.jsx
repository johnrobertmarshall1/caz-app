import { useState, useEffect, useCallback, useMemo } from "react";
import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import seedData from "./data.json";

// --- Leaflet icon setup ---
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const selectedIcon = new L.Icon({
  iconUrl: "https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-red.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], shadowSize: [41, 41],
});

const defaultIcon = new L.Icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34], shadowSize: [41, 41],
});

// --- Helpers ---

function formatTime(timeStr) {
  if (!timeStr) return "--:--";
  const [h, m] = timeStr.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hour = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${hour}:${m.toString().padStart(2, "0")} ${period}`;
}

function formatCountdown(ms) {
  if (ms <= 0) return "NOW";
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function formatDateShort(d) {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function priceDisplay(range) {
  const n = range || 2;
  return (
    <span className="price">
      {"$".repeat(n)}
      <span className="inactive">{"$".repeat(4 - n)}</span>
    </span>
  );
}

function sourceBadge(source) {
  const labels = { resy_api: "API", known_pattern: "Known", venue_description: "Verified", default: "Estimated" };
  const cls = source === "resy_api" ? "api" : source === "known_pattern" ? "known" : "default";
  return <span className={`source-badge ${cls}`}>{labels[source] || "Est."}</span>;
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Build a Resy deep link with date and party size pre-filled */
function resyDeepLink(restaurant, date, seats) {
  const slug = restaurant.resy_url
    ? restaurant.resy_url.replace("https://resy.com/cities/ny/", "")
    : slugify(restaurant.name);
  const dateStr = date.toISOString().split("T")[0];
  return `https://resy.com/cities/ny/${slug}?date=${dateStr}&seats=${seats}`;
}

/** Google Calendar URL for a release-time reminder */
function googleCalendarUrl(restaurant) {
  const releaseTime = restaurant.release?.release_time || "09:00";
  const [hours, minutes] = releaseTime.split(":").map(Number);
  const next = new Date(restaurant.next_release);
  const start = new Date(next);
  start.setHours(hours, minutes, 0, 0);
  const end = new Date(start);
  end.setMinutes(end.getMinutes() + 15);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const title = encodeURIComponent(`${restaurant.name} - Resy Release`);
  const details = encodeURIComponent(
    `Reservations for ${restaurant.name} open now!\nBook at: ${restaurant.resy_url || "https://resy.com"}\nRelease window: ${restaurant.release?.days_ahead || "?"} days ahead`
  );
  const location = encodeURIComponent(restaurant.address || "");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${fmt(start)}/${fmt(end)}&details=${details}&location=${location}&sf=true`;
}

function googleCalendarUrlBatch(restaurants) {
  if (restaurants.length === 1) return googleCalendarUrl(restaurants[0]);
  const details = restaurants
    .map((r) => `${r.name} @ ${formatTime(r.release?.release_time || "09:00")} ET - ${r.resy_url || ""}`)
    .join("\n");
  const sorted = [...restaurants].sort((a, b) => new Date(a.next_release) - new Date(b.next_release));
  const earliest = new Date(sorted[0].next_release);
  const end = new Date(earliest);
  end.setMinutes(end.getMinutes() + 30);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Resy Releases: ${restaurants.length} restaurants`)}&dates=${fmt(earliest)}/${fmt(end)}&details=${encodeURIComponent(details)}&sf=true`;
}

/** Load and hydrate restaurant data (works client-side with bundled JSON) */
function loadRestaurants() {
  const now = new Date();
  return seedData.map((r) => {
    const [hours, minutes] = (r.release?.release_time || "09:00").split(":").map(Number);
    const todayRelease = new Date(now);
    todayRelease.setHours(hours, minutes, 0, 0);
    const nextRelease = todayRelease > now ? todayRelease : new Date(todayRelease.getTime() + 86400000);
    return { ...r, next_release: nextRelease.toISOString() };
  });
}

// --- Map fly-to ---
function FlyTo({ center, zoom }) {
  const map = useMap();
  useEffect(() => {
    if (center) map.flyTo(center, zoom || 16, { duration: 0.8 });
  }, [center, zoom, map]);
  return null;
}

// --- Quick Book Panel ---
function QuickBookPanel({ allRestaurants, now, onFocusMap }) {
  const STORAGE_KEY = "caz_quick_books";
  const [showForm, setShowForm] = useState(false);
  const [restaurantId, setRestaurantId] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("19:00");
  const [seats, setSeats] = useState(2);
  const [bookings, setBookings] = useState(() => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); }
    catch { return []; }
  });

  // Persist bookings
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bookings));
  }, [bookings]);

  const selectedRestaurant = allRestaurants.find((r) => String(r.id) === String(restaurantId));

  // Calculate when reservations open for the chosen date
  const releaseInfo = useMemo(() => {
    if (!selectedRestaurant || !date) return null;
    const daysAhead = selectedRestaurant.release?.days_ahead || 14;
    const releaseTime = selectedRestaurant.release?.release_time || "09:00";
    const [rh, rm] = releaseTime.split(":").map(Number);

    const dinnerDate = new Date(date + "T00:00:00");
    const releaseDate = new Date(dinnerDate);
    releaseDate.setDate(releaseDate.getDate() - daysAhead);
    releaseDate.setHours(rh, rm, 0, 0);

    const msUntil = releaseDate - now;
    const isPast = msUntil <= 0;

    return { releaseDate, daysAhead, releaseTime, msUntil, isPast };
  }, [selectedRestaurant, date, now]);

  const addBooking = () => {
    if (!selectedRestaurant || !date || !releaseInfo) return;
    const newBooking = {
      id: Date.now(),
      restaurantId: selectedRestaurant.id,
      restaurantName: selectedRestaurant.name,
      neighborhood: selectedRestaurant.neighborhood,
      resyUrl: selectedRestaurant.resy_url,
      dinnerDate: date,
      dinnerTime: time,
      seats,
      releaseDate: releaseInfo.releaseDate.toISOString(),
      releaseTime: selectedRestaurant.release?.release_time || "09:00",
      daysAhead: releaseInfo.daysAhead,
    };
    setBookings((prev) => [...prev, newBooking]);
    setShowForm(false);
    setRestaurantId("");
    setDate("");
    setTime("19:00");
    setSeats(2);
  };

  const removeBooking = (id) => {
    setBookings((prev) => prev.filter((b) => b.id !== id));
  };

  // Sort bookings by release date (soonest first)
  const sortedBookings = [...bookings].sort(
    (a, b) => new Date(a.releaseDate) - new Date(b.releaseDate)
  );

  // Google Calendar reminder for a booking's release time
  const gcalReminderUrl = (booking) => {
    const start = new Date(booking.releaseDate);
    const end = new Date(start);
    end.setMinutes(end.getMinutes() + 15);
    const fmt = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const slug = booking.resyUrl ? booking.resyUrl.replace("https://resy.com/cities/ny/", "") : slugify(booking.restaurantName);
    const deepLink = `https://resy.com/cities/ny/${slug}?date=${booking.dinnerDate}&seats=${booking.seats}`;
    const title = encodeURIComponent(`Book ${booking.restaurantName} - Resy Opens NOW`);
    const details = encodeURIComponent(
      `Reservations for ${booking.restaurantName} on ${booking.dinnerDate} open RIGHT NOW!\n\nClick to book: ${deepLink}\n\nParty size: ${booking.seats}\nDesired time: ${booking.dinnerTime}`
    );
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${fmt(start)}/${fmt(end)}&details=${details}&sf=true`;
  };

  return (
    <div className="quickbook-panel">
      <div className="quickbook-header">
        <span>Quick Book</span>
        <button className="btn btn-sm" onClick={() => setShowForm(!showForm)}>
          {showForm ? "Cancel" : "+ New"}
        </button>
      </div>

      {showForm && (
        <div className="quickbook-form">
          <label>
            <span className="form-label">Restaurant</span>
            <select value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)}>
              <option value="">Select a restaurant...</option>
              {allRestaurants
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.neighborhood})
                  </option>
                ))}
            </select>
          </label>
          <div className="form-row">
            <label>
              <span className="form-label">Dinner Date</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} min={new Date().toISOString().split("T")[0]} />
            </label>
            <label>
              <span className="form-label">Preferred Time</span>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            <label>
              <span className="form-label">Party Size</span>
              <select value={seats} onChange={(e) => setSeats(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>{n} {n === 1 ? "guest" : "guests"}</option>
                ))}
              </select>
            </label>
          </div>

          {selectedRestaurant && date && releaseInfo && (
            <div className={`quickbook-preview ${releaseInfo.isPast ? "past" : "future"}`}>
              <strong>{selectedRestaurant.name}</strong> releases reservations{" "}
              <strong>{releaseInfo.daysAhead} days</strong> in advance at{" "}
              <strong>{formatTime(releaseInfo.releaseTime)} ET</strong>.
              <br />
              {releaseInfo.isPast ? (
                <span className="preview-status live">
                  Reservations for {date} are already open!{" "}
                  <a href={resyDeepLink(selectedRestaurant, new Date(date), seats)} target="_blank" rel="noopener noreferrer">
                    Book now on Resy
                  </a>
                </span>
              ) : (
                <span className="preview-status future">
                  Opens on <strong>{formatDateShort(releaseInfo.releaseDate)}</strong> at{" "}
                  <strong>{formatTime(releaseInfo.releaseTime)} ET</strong>
                  <br />
                  Countdown: <strong>{formatCountdown(releaseInfo.msUntil)}</strong>
                </span>
              )}
              {(() => {
                const start = new Date(releaseInfo.releaseDate);
                const end = new Date(start);
                end.setMinutes(end.getMinutes() + 15);
                const fmt = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
                const deepLink = resyDeepLink(selectedRestaurant, new Date(date), seats);
                const title = encodeURIComponent(`Book ${selectedRestaurant.name} - Resy Releases`);
                const details = encodeURIComponent(
                  `Reservations for ${selectedRestaurant.name} on ${date} open now!\n\nBook here: ${deepLink}\n\nParty size: ${seats}\nDesired time: ${time}`
                );
                const location = encodeURIComponent(selectedRestaurant.address || "");
                const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${fmt(start)}/${fmt(end)}&details=${details}&location=${location}&sf=true`;
                return (
                  <a className="btn btn-gcal" href={gcalUrl} target="_blank" rel="noopener noreferrer">
                    Add Release to Google Calendar
                  </a>
                );
              })()}
            </div>
          )}

          <button className="btn btn-primary" onClick={addBooking} disabled={!selectedRestaurant || !date}>
            {releaseInfo?.isPast ? "Add Booking (Already Open)" : "Schedule Quick Book"}
          </button>
        </div>
      )}

      {sortedBookings.length === 0 && !showForm && (
        <div className="quickbook-empty">No scheduled bookings yet. Click "+ New" to set one up.</div>
      )}

      <div className="quickbook-list">
        {sortedBookings.map((booking) => {
          const releaseDate = new Date(booking.releaseDate);
          const msUntil = releaseDate - now;
          const isPast = msUntil <= 0;
          const isLive = isPast && msUntil > -900000;
          const isSoon = msUntil > 0 && msUntil <= 3600000;
          const deepLink = resyDeepLink(
            { resy_url: booking.resyUrl, name: booking.restaurantName },
            new Date(booking.dinnerDate),
            booking.seats
          );

          return (
            <div key={booking.id} className={`quickbook-item ${isLive ? "live" : isSoon ? "soon" : isPast ? "past" : ""}`}>
              <div className="qb-main">
                <div className="qb-name">{booking.restaurantName}</div>
                <div className="qb-detail">
                  {booking.neighborhood} &middot; {booking.dinnerDate} &middot; {booking.dinnerTime} &middot; {booking.seats} guests
                </div>
                <div className="qb-release">
                  {isLive ? (
                    <span className="qb-badge live">RESERVATIONS OPEN NOW</span>
                  ) : isPast ? (
                    <span className="qb-badge open">Already open</span>
                  ) : isSoon ? (
                    <span className="qb-badge soon">Opens in {formatCountdown(msUntil)}</span>
                  ) : (
                    <span className="qb-badge">Opens {formatDateShort(releaseDate)} at {formatTime(booking.releaseTime)} ET &middot; {formatCountdown(msUntil)}</span>
                  )}
                </div>
              </div>
              <div className="qb-actions">
                <a className="btn btn-sm" href={deepLink} target="_blank" rel="noopener noreferrer">
                  {isPast ? "Book Now" : "Open Resy"}
                </a>
                <a className="btn btn-sm" href={gcalReminderUrl(booking)} target="_blank" rel="noopener noreferrer" title="Add release reminder to Google Calendar">
                  Remind Me
                </a>
                <button className="btn btn-sm btn-delete" onClick={() => removeBooking(booking.id)} title="Remove">
                  X
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// --- Restaurant Card ---
function RestaurantCard({ restaurant, now, isSelected, onSelect, onFocusMap, selected, onQuickBook }) {
  const releaseTime = restaurant.release?.release_time || "09:00";
  const nextRelease = new Date(restaurant.next_release);
  const diff = nextRelease - now;
  const isNow = diff <= 0 && diff > -900000;
  const isSoon = diff > 0 && diff <= 3600000;

  let cardClass = "restaurant-card";
  if (isNow) cardClass += " releasing-now";
  else if (isSoon) cardClass += " releasing-soon";
  if (isSelected) cardClass += " card-selected";

  let countdownClass = "countdown";
  if (isNow) countdownClass += " now";
  else if (isSoon) countdownClass += " soon";
  else countdownClass += " later";

  return (
    <div className={cardClass}>
      <div className="card-checkbox">
        <input type="checkbox" checked={selected} onChange={() => onSelect(restaurant.id)} title="Select for calendar export" />
      </div>
      <div className="card-main">
        <div className="card-name">
          {restaurant.resy_url ? (
            <a href={restaurant.resy_url} target="_blank" rel="noopener noreferrer">{restaurant.name}</a>
          ) : restaurant.name}
          <button className="map-pin-btn" onClick={() => onFocusMap(restaurant)} title="Show on map">&#9673;</button>
        </div>
        <div className="card-meta">
          <span>{restaurant.neighborhood}</span>
          <span>{restaurant.cuisine}</span>
          <span>{priceDisplay(restaurant.price_range)}</span>
          {restaurant.popularity >= 75 && <span className={`popularity-badge ${restaurant.popularity >= 90 ? "hot" : "popular"}`}>{restaurant.popularity >= 90 ? "Hot" : "Popular"}</span>}
          <span>{sourceBadge(restaurant.release?.source)}</span>
        </div>
        <div className="card-meta" style={{ marginTop: 4 }}>
          <span>{restaurant.address}</span>
          <span>Books {restaurant.release?.days_ahead || "?"}d ahead</span>
        </div>
        <div className="card-actions">
          <button className="btn" onClick={() => onQuickBook(restaurant)}>Quick Book</button>
          <a className="btn" href={googleCalendarUrl(restaurant)} target="_blank" rel="noopener noreferrer">+ Google Cal</a>
          {restaurant.resy_url && (
            <a className="btn" href={restaurant.resy_url} target="_blank" rel="noopener noreferrer">Book on Resy</a>
          )}
        </div>
      </div>
      <div className="card-release">
        <div className="release-label">Next Release</div>
        <div className="release-time">{formatTime(releaseTime)}</div>
        <div className="release-label">ET Daily</div>
        <div className={countdownClass}>{isNow ? "LIVE NOW" : formatCountdown(diff)}</div>
      </div>
    </div>
  );
}

// --- Trending Panel ---
function TrendingPanel({ restaurants, now }) {
  const top5 = useMemo(() => [...restaurants].sort((a, b) => (b.popularity || 0) - (a.popularity || 0) || (b.rating || 0) - (a.rating || 0)).slice(0, 5), [restaurants]);
  if (top5.length === 0) return null;

  return (
    <div className="trending-panel">
      <div className="trending-header">Top 5 Most Popular</div>
      <div className="trending-list">
        {top5.map((r, i) => {
          const diff = new Date(r.next_release) - now;
          const isLive = diff <= 0 && diff > -300000;
          const isSoon = diff > 0 && diff <= 1800000;
          return (
            <div key={r.id} className={`trending-item ${isLive ? "live" : isSoon ? "soon" : ""}`}>
              <span className="trending-rank">{i + 1}</span>
              <div className="trending-info">
                <span className="trending-name">{r.name}</span>
                <span className="trending-detail">{r.neighborhood} &middot; {formatTime(r.release?.release_time)}</span>
              </div>
              <div className="trending-status">
                {isLive ? <span className="trending-badge live">LIVE</span>
                  : isSoon ? <span className="trending-badge soon">{formatCountdown(diff)}</span>
                  : <span className="trending-badge">{formatTime(r.release?.release_time)}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// --- Map ---
function RestaurantMap({ restaurants, focusedRestaurant }) {
  const center = focusedRestaurant ? [focusedRestaurant.lat, focusedRestaurant.lng] : [40.728, -73.996];
  return (
    <div className="map-container">
      <MapContainer center={center} zoom={13} style={{ height: "100%", width: "100%", borderRadius: 8 }}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {focusedRestaurant && <FlyTo center={[focusedRestaurant.lat, focusedRestaurant.lng]} zoom={16} />}
        {restaurants.map((r) => r.lat && r.lng && (
          <Marker key={r.id} position={[r.lat, r.lng]} icon={focusedRestaurant?.id === r.id ? selectedIcon : defaultIcon}>
            <Popup>
              <strong>{r.name}</strong><br />
              {r.neighborhood} &middot; {r.cuisine}<br />
              Release: {formatTime(r.release?.release_time)} ET<br />
              {r.resy_url && <a href={r.resy_url} target="_blank" rel="noopener noreferrer">Book on Resy</a>}
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

// --- Main App ---
export default function App() {
  const allRestaurants = useMemo(() => loadRestaurants(), []);
  const [now, setNow] = useState(new Date());
  const [search, setSearch] = useState("");
  const [cuisineFilter, setCuisineFilter] = useState("");
  const [neighborhoodFilter, setNeighborhoodFilter] = useState("");
  const [priceFilter, setPriceFilter] = useState("");
  const [sortBy, setSortBy] = useState("release_time");
  const [focusedRestaurant, setFocusedRestaurant] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [quickBookTarget, setQuickBookTarget] = useState(null);

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  // Derive filters from data
  const cuisines = useMemo(() => {
    const set = new Set();
    allRestaurants.forEach((r) => { if (r.cuisine) r.cuisine.split(",").forEach((c) => set.add(c.trim())); });
    return [...set].sort();
  }, [allRestaurants]);

  const neighborhoods = useMemo(() => {
    const set = new Set();
    allRestaurants.forEach((r) => { if (r.neighborhood) set.add(r.neighborhood); });
    return [...set].sort();
  }, [allRestaurants]);

  // Debounced search
  const [searchInput, setSearchInput] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Filter and sort
  const restaurants = useMemo(() => {
    let list = [...allRestaurants];

    // Refresh next_release times
    const nowMs = now.getTime();
    list = list.map((r) => {
      const [h, m] = (r.release?.release_time || "09:00").split(":").map(Number);
      const today = new Date(now);
      today.setHours(h, m, 0, 0);
      const nextRelease = today.getTime() > nowMs ? today : new Date(today.getTime() + 86400000);
      return { ...r, next_release: nextRelease.toISOString() };
    });

    if (search) {
      const s = search.toLowerCase();
      list = list.filter((r) => r.name.toLowerCase().includes(s) || (r.cuisine && r.cuisine.toLowerCase().includes(s)) || (r.neighborhood && r.neighborhood.toLowerCase().includes(s)));
    }
    if (cuisineFilter) list = list.filter((r) => r.cuisine && r.cuisine.toLowerCase().includes(cuisineFilter.toLowerCase()));
    if (neighborhoodFilter) list = list.filter((r) => r.neighborhood && r.neighborhood.toLowerCase().includes(neighborhoodFilter.toLowerCase()));
    if (priceFilter) list = list.filter((r) => r.price_range === parseInt(priceFilter));

    switch (sortBy) {
      case "name": list.sort((a, b) => a.name.localeCompare(b.name)); break;
      case "popularity": list.sort((a, b) => (b.popularity || 0) - (a.popularity || 0)); break;
      case "price_asc": list.sort((a, b) => (a.price_range || 0) - (b.price_range || 0)); break;
      case "price_desc": list.sort((a, b) => (b.price_range || 0) - (a.price_range || 0)); break;
      default: list.sort((a, b) => new Date(a.next_release) - new Date(b.next_release));
    }
    return list;
  }, [allRestaurants, search, cuisineFilter, neighborhoodFilter, priceFilter, sortBy, now]);

  const toggleSelect = (id) => {
    setSelectedIds((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  };
  const selectAll = () => setSelectedIds(new Set(restaurants.map((r) => r.id)));
  const selectNone = () => setSelectedIds(new Set());
  const exportSelectedToGCal = () => {
    const sel = restaurants.filter((r) => selectedIds.has(r.id));
    if (sel.length > 0) window.open(googleCalendarUrlBatch(sel), "_blank");
  };

  const stats = useMemo(() => {
    const releasing1h = restaurants.filter((r) => { const d = new Date(r.next_release) - now; return d > 0 && d <= 3600000; }).length;
    const uc = new Set();
    restaurants.forEach((r) => { if (r.cuisine) r.cuisine.split(",").forEach((c) => uc.add(c.trim())); });
    return { total: restaurants.length, releasing1h, cuisines: uc.size };
  }, [restaurants, now]);

  return (
    <div className="app">
      <header className="header">
        <h1><span>ResyRelease</span></h1>
        <p className="header-sub">Reservation release times for top restaurants in downtown Manhattan (south of 34th St)</p>
        <div className="header-actions">
          {selectedIds.size > 0 && (
            <button className="btn btn-accent" onClick={exportSelectedToGCal}>
              Export {selectedIds.size} Selected to Google Cal
            </button>
          )}
        </div>
      </header>

      {/* Top section: Map + Trending + Quick Book */}
      <div className="top-section">
        <RestaurantMap restaurants={restaurants} focusedRestaurant={focusedRestaurant} />
        <div className="right-panels">
          <TrendingPanel restaurants={restaurants} now={now} />
          <QuickBookPanel allRestaurants={allRestaurants} now={now} onFocusMap={setFocusedRestaurant} />
        </div>
      </div>

      <div className="stats-bar">
        <div className="stat"><span className="stat-value">{stats.total}</span><span className="stat-label">restaurants</span></div>
        <div className="stat"><span className="stat-value">{stats.releasing1h}</span><span className="stat-label">releasing within 1h</span></div>
        <div className="stat"><span className="stat-value">{stats.cuisines}</span><span className="stat-label">cuisines</span></div>
        {selectedIds.size > 0 && <div className="stat"><span className="stat-value">{selectedIds.size}</span><span className="stat-label">selected</span></div>}
      </div>

      <div className="toolbar">
        <input className="search-input" type="text" placeholder="Search restaurants, cuisines, neighborhoods..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        <select className="filter-select" value={cuisineFilter} onChange={(e) => setCuisineFilter(e.target.value)}>
          <option value="">All Cuisines</option>
          {cuisines.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="filter-select" value={neighborhoodFilter} onChange={(e) => setNeighborhoodFilter(e.target.value)}>
          <option value="">All Neighborhoods</option>
          {neighborhoods.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <select className="filter-select" value={priceFilter} onChange={(e) => setPriceFilter(e.target.value)}>
          <option value="">All Prices</option>
          <option value="1">$</option><option value="2">$$</option><option value="3">$$$</option><option value="4">$$$$</option>
        </select>
        <select className="filter-select" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
          <option value="release_time">Sort: Next Release</option>
          <option value="popularity">Sort: Most Popular</option>
          <option value="name">Sort: Name A-Z</option>
          <option value="price_asc">Sort: Price Low-High</option>
          <option value="price_desc">Sort: Price High-Low</option>
        </select>
        <button className="btn" onClick={selectAll}>Select All</button>
        <button className="btn" onClick={selectNone}>Clear</button>
      </div>

      <div className="restaurant-grid">
        {restaurants.map((r) => (
          <RestaurantCard
            key={r.id} restaurant={r} now={now}
            isSelected={focusedRestaurant?.id === r.id}
            selected={selectedIds.has(r.id)}
            onSelect={toggleSelect}
            onFocusMap={setFocusedRestaurant}
            onQuickBook={(rest) => {
              setQuickBookTarget(rest);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        ))}
      </div>
    </div>
  );
}
