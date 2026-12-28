/* =========================================================
   ONECLICK — BOOKING DETAILS
   Dynamic Booking Details from Django REST API
   ========================================================= */

const USE_LOCAL_BACKEND = (
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost"
);

const API_BASE = USE_LOCAL_BACKEND
    ? "http://127.0.0.1:8000/api"
    : "https://oneclick-backend-6hk7.onrender.com/api";

let currentBookingAddress = "";

let currentBookingLatitude = null;

let currentBookingLongitude = null;

let googleMapsReady = false;


/* =========================================================
   LEAFLET MAP INITIALIZATION
   ========================================================= */
let bookingMap = null;
let bookingMarker = null;

// Provider live tracking
let providerLiveMarker = null;
let providerLocationPolling = null;
let providerLocationRequestInProgress = false;

// Provider live route
let providerRouteLine = null;
let lastRoutedProviderPosition = null;
let routeRequestInProgress = false;
// Booking completion detection
let bookingCompletionPolling = null;
let previousBookingStatus = null;
let completionCheckInProgress = false;

window.initializeBookingMap = function(
    address,
    latitude,
    longitude
) {
    if (address !== undefined) {
        currentBookingAddress = String(address || "");
    }

    if (latitude !== undefined) {
        currentBookingLatitude = latitude;
    }

    if (longitude !== undefined) {
        currentBookingLongitude = longitude;
    }

    const mapContainer = document.querySelector("#bookingMap");
    const openMapsButton = document.querySelector("#openGoogleMapsBtn");

    if (!mapContainer) {
        console.error("Booking map container not found.");
        return;
    }

    const bookingAddress = currentBookingAddress.trim();

    if (!bookingAddress) {
        mapContainer.innerHTML = `
            <div class="map-loading">
                <i class="fa-solid fa-circle-info"></i>
                <span>Location is not available.</span>
            </div>
        `;

        if (openMapsButton) {
            openMapsButton.classList.add("disabled");
            openMapsButton.removeAttribute("href");
        }

        return;
    }

    setupGoogleMapsButton(bookingAddress);

    if (typeof L === "undefined") {
        mapContainer.innerHTML = `
            <div class="map-loading">
                <i class="fa-solid fa-circle-info"></i>
                <span>Leaflet could not load. Check your internet connection.</span>
            </div>
        `;
        return;
    }

    if (
        currentBookingLatitude === null ||
        currentBookingLatitude === undefined ||
        currentBookingLongitude === null ||
        currentBookingLongitude === undefined
    ) {
        mapContainer.innerHTML = `
            <div class="map-loading">
                <i class="fa-solid fa-location-dot"></i>
                <span>Map coordinates are not available.</span>
            </div>
        `;
        return;
    }

    const latitudeNumber = Number(currentBookingLatitude);
    const longitudeNumber = Number(currentBookingLongitude);

    if (
        !Number.isFinite(latitudeNumber) ||
        !Number.isFinite(longitudeNumber) ||
        latitudeNumber < -90 ||
        latitudeNumber > 90 ||
        longitudeNumber < -180 ||
        longitudeNumber > 180
    ) {
        console.error("Invalid booking coordinates.");
        return;
    }

    const location = [
        latitudeNumber,
        longitudeNumber
    ];

    // Create the map only once.
    if (!bookingMap) {
        mapContainer.innerHTML = "";

        bookingMap = L.map("bookingMap").setView(location, 15);

        L.tileLayer(
            "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
            {
                maxZoom: 19,
                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            }
        ).addTo(bookingMap);

        bookingMarker = L.marker(location)
            .addTo(bookingMap)
            .bindPopup("Customer Service Location");
    } else {
        bookingMap.setView(location, 15);
        bookingMarker.setLatLng(location);
    }

    // Fix map sizing after rendering.
    setTimeout(function() {
        bookingMap.invalidateSize();
    }, 100);

    console.log("Leaflet booking map loaded:", location);
};

/* =========================================================
   PROVIDER LIVE LOCATION TRACKING
   ========================================================= */

function stopProviderLocationTracking() {

    if (providerLocationPolling) {
        clearInterval(providerLocationPolling);
        providerLocationPolling = null;
    }

    providerLocationRequestInProgress = false;
}


async function updateProviderLiveLocation(bookingId) {

    if (
        !bookingMap ||
        providerLocationRequestInProgress
    ) {
        return;
    }

    const token = localStorage.getItem("access_token");

    if (!token) {
        stopProviderLocationTracking();
        return;
    }

    providerLocationRequestInProgress = true;

    try {

        const response = await fetch(
            `${API_BASE}/bookings/${bookingId}/location/`,
            {
                method: "GET",
                headers: {
                    "Authorization": `Bearer ${token}`,
                    "Content-Type": "application/json"
                }
            }
        );

        if (!response.ok) {

            console.warn(
                "Provider location unavailable:",
                response.status
            );

            if ([400, 404].includes(response.status)) {
                stopProviderLocationTracking();
            }

            return;
        }

        const data = await response.json();

        if (
            !["on_the_way", "in_progress"].includes(data.status)
        ) {
            stopProviderLocationTracking();
            return;
        }

        const latitude = Number(data.provider_latitude);
        const longitude = Number(data.provider_longitude);

        if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            latitude < -90 ||
            latitude > 90 ||
            longitude < -180 ||
            longitude > 180
        ) {
            console.log("Waiting for provider GPS coordinates.");
            return;
        }

        const providerPosition = [latitude, longitude];

        if (!providerLiveMarker) {

            const motorcycleIcon = L.divIcon({
                className: "provider-live-icon",
                html: '<i class="fa-solid fa-motorcycle"></i>',
                iconSize: [42, 42],
                iconAnchor: [21, 21]
            });

            providerLiveMarker = L.marker(
                providerPosition,
                { icon: motorcycleIcon }
            )
            .addTo(bookingMap)
            .bindPopup("Your provider is here");
            // Automatically show both markers only once.
const locations = [
    bookingMarker.getLatLng(),
    providerLiveMarker.getLatLng()
];

const bounds = L.latLngBounds(locations);

bookingMap.fitBounds(bounds, {
    padding: [50, 50],
    maxZoom: 14
});

        } else {

            providerLiveMarker.setLatLng(providerPosition);

        }

                // Update the road route as the provider moves.
        updateProviderRoute(providerPosition);

        console.log(
            "Provider location updated:",
            providerPosition
        );

             





    } catch (error) {

        console.error(
            "Provider tracking error:",
            error
        );

    } finally {

        providerLocationRequestInProgress = false;

    }
}

/* =========================================================
   PROVIDER LIVE ROAD ROUTE
   ========================================================= */

async function updateProviderRoute(providerPosition) {

    if (
        routeRequestInProgress ||
        !bookingMarker
    ) {
        return;
    }

    // Avoid requesting a route if the provider has barely moved.
    if (lastRoutedProviderPosition) {

        const previous = L.latLng(
            lastRoutedProviderPosition[0],
            lastRoutedProviderPosition[1]
        );

        const current = L.latLng(
            providerPosition[0],
            providerPosition[1]
        );

        if (previous.distanceTo(current) < 50) {
            return;
        }
    }

    routeRequestInProgress = true;

    try {

        const customerPosition = bookingMarker.getLatLng();

        const url =
            `https://router.project-osrm.org/route/v1/driving/` +
            `${providerPosition[1]},${providerPosition[0]};` +
            `${customerPosition.lng},${customerPosition.lat}` +
            `?overview=full&geometries=geojson`;

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("Route request failed.");
        }

        const data = await response.json();

        if (
            data.code !== "Ok" ||
            !data.routes ||
            !data.routes.length
        ) {
            console.warn("No road route found.");
            return;
        }

        const routeCoordinates =
            data.routes[0].geometry.coordinates.map(
                function(point) {
                    return [point[1], point[0]];
                }
            );

        if (providerRouteLine) {

            providerRouteLine.setLatLngs(routeCoordinates);

        } else {

            providerRouteLine = L.polyline(
                routeCoordinates,
                {
                    color: "#2563eb",
                    weight: 5,
                    opacity: 0.8
                }
            ).addTo(bookingMap);

        }

        lastRoutedProviderPosition = providerPosition;

        console.log("Provider road route updated.");

    } catch (error) {

        console.error("ROUTE UPDATE ERROR:", error);

    } finally {

        routeRequestInProgress = false;

    }
}


function startProviderLocationTracking(bookingId, bookingStatus) {

    stopProviderLocationTracking();

    if (
        !["on_the_way", "in_progress"].includes(bookingStatus)
    ) {
        return;
    }

    // Get the first location immediately.
    updateProviderLiveLocation(bookingId);

    // Refresh location every 4 seconds.
    providerLocationPolling = setInterval(
        function() {
            updateProviderLiveLocation(bookingId);
        },
        4000
    );

}


/* =========================================================
   GOOGLE MAPS DIRECTIONS BUTTON
   ========================================================= */

function setupGoogleMapsButton(address) {
    const button = document.querySelector("#openGoogleMapsBtn");

    if (!button || !address) {
        return;
    }

    const mapAddress = `${address}, Kathmandu, Nepal`;

    const mapsUrl =
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapAddress)}`;

    button.href = mapsUrl;
    button.target = "_blank";
    button.rel = "noopener noreferrer";
    button.classList.remove("disabled");

    console.log("Google Maps directions URL prepared.");
}

/* =========================================================
   PAGE LOAD
   ========================================================= */

document.addEventListener(
    "DOMContentLoaded",
    function() {
        console.log("=================================");
        console.log("ONECLICK BOOKING DETAILS");
        console.log("=================================");

        const accessToken =
            localStorage.getItem("access_token");

        if (!accessToken) {
            console.log("No access token found.");
            window.location.href = "login.html";
            return;
        }

        const urlParams =
            new URLSearchParams(window.location.search);

        const bookingId =
            urlParams.get("id");

        if (!bookingId) {
            console.error(
                "Booking ID is missing from URL."
            );

            alert("Booking ID is missing.");

            window.location.href =
                "customer-dashboard.html";

            return;
        }

        console.log(
            "Loading booking:",
            bookingId
        );

      loadBooking(bookingId);
setupLogout();
setupInvoiceButtons();
setupDashboardLink();
setupBottomActionButtons();
    }
);

/* =========================================================
   AUTOMATIC BOOKING COMPLETION CHECK
   ========================================================= */


function startBookingCompletionPolling(bookingId) {

    if (bookingCompletionPolling) {
        clearInterval(bookingCompletionPolling);
        bookingCompletionPolling = null;
    }

    // Remember the current payment status.
    let previousPaymentStatus = String(
        (window.currentBooking || {}).payment_status || ""
    ).toLowerCase();

    bookingCompletionPolling = setInterval(
        async function() {

            if (completionCheckInProgress || document.hidden) {
                return;
            }

            const token = localStorage.getItem("access_token");

            if (!token) {
                return;
            }

            completionCheckInProgress = true;

            try {

                const response = await fetch(
                    `${API_BASE}/bookings/${bookingId}/`,
                    {
                        headers: {
                            "Authorization": `Bearer ${token}`,
                            "Content-Type": "application/json"
                        }
                    }
                );

                if (!response.ok) {
                    return;
                }

                const booking = await response.json();
                window.currentBooking = booking;

                const currentPaymentStatus = String(
                    booking.payment_status || ""
                ).toLowerCase();

                const statusChanged =
                    booking.status !== previousBookingStatus;

                const paymentChanged =
                    currentPaymentStatus !== previousPaymentStatus;

                // Keep the latest booking available to invoice buttons.
                window.currentBooking = booking;

                // Refresh the page when booking or payment status changes.
                if (statusChanged || paymentChanged) {

                    renderBooking(booking);

                    console.log(
                        "Booking/payment updated:",
                        booking.status,
                        currentPaymentStatus
                    );
                }

                // Detect completion only once.
                if (
                    booking.status === "completed" &&
                    previousBookingStatus !== "completed"
                ) {

                    console.log("Booking completed!");

                    setTimeout(function() {

                        const invoice =
                            document.querySelector("#invoiceSection");

                        if (invoice) {
                            invoice.scrollIntoView({
                                behavior: "smooth",
                                block: "start"
                            });
                        }

                    }, 400);
                }

                previousBookingStatus = booking.status;
                previousPaymentStatus = currentPaymentStatus;

            } catch (error) {

                console.error(
                    "BOOKING/PAYMENT REFRESH ERROR:",
                    error
                );

            } finally {

                completionCheckInProgress = false;

            }

        },
        4000
    );
}


/* =========================================================
   BOTTOM ACTION BUTTONS
   ========================================================= */

function setupBottomActionButtons() {

    const bookAgainButton =
        document.querySelector("#bookAgainBtn");

    const contactProviderButton =
        document.querySelector("#contactProviderBtn");

    const backToHistoryButton =
        document.querySelector("#backToHistoryBtn");

    if (bookAgainButton) {
        bookAgainButton.addEventListener("click", function() {

            const booking = window.currentBooking;

            if (!booking) {
                alert("Booking information is not loaded yet.");
                return;
            }

            const params = new URLSearchParams();

            if (booking.service) {
                params.set("service_id", booking.service);
            }

            if (booking.provider) {
                params.set("provider_id", booking.provider);
            }

            const query = params.toString();

            window.location.href = query
                ? `booking.html?${query}`
                : "booking.html";
        });
    }

    if (contactProviderButton) {
        contactProviderButton.addEventListener("click", function() {

            const booking = window.currentBooking;

            if (!booking || !booking.provider) {
                alert("Provider information is not available.");
                return;
            }

            window.location.href =
                `chat.html?provider_id=${encodeURIComponent(booking.provider)}`;
        });
    }

    if (backToHistoryButton) {
        backToHistoryButton.addEventListener("click", function() {
            window.location.href = "booking-history.html";
        });
    }
}




/* =========================================================
   LOAD BOOKING
   ========================================================= */

async function loadBooking(bookingId) {
    const token =
        localStorage.getItem("access_token");

    try {
        const response =
            await fetch(
                `${API_BASE}/bookings/${bookingId}/`,
                {
                    method: "GET",
                    headers: {
                        "Authorization": `Bearer ${token}`,
                        "Content-Type": "application/json"
                    }
                }
            );

        console.log(
            "Booking API status:",
            response.status
        );

        if (response.status === 401) {
            localStorage.removeItem("access_token");
            localStorage.removeItem("refresh_token");

            window.location.href =
                "login.html";

            return;
        }

        if (response.status === 404) {
            alert("Booking not found.");

            window.location.href =
                "customer-dashboard.html";

            return;
        }

        if (!response.ok) {
            throw new Error(
                `Booking request failed: ${response.status}`
            );
        }

        const booking =
            await response.json();
            window.currentBooking = booking;

        console.log(
            "REAL BOOKING:",
            booking
        );

        console.log("BOOKING LOCATION DEBUG:", {
    address: booking.address,
    latitude: booking.latitude,
    longitude: booking.longitude
});

        renderBooking(booking);
        previousBookingStatus = booking.status;

startBookingCompletionPolling(booking.id);

       currentBookingAddress =
    booking.address || "";

currentBookingLatitude =
    booking.latitude;

currentBookingLongitude =
    booking.longitude;

setupGoogleMapsButton(
    currentBookingAddress
);

if (
    typeof window.initializeBookingMap ===
    "function"
) {
    window.initializeBookingMap(
        currentBookingAddress,
        currentBookingLatitude,
        currentBookingLongitude
    );
}

        if (booking.provider) {
            loadProvider(
                booking.provider
            );
        }

        setupCancelBooking(
            booking
        );
        // Start or stop provider live tracking based on booking status.
startProviderLocationTracking(
    booking.id,
    booking.status
);
    }
    catch (error) {
        console.error(
            "BOOKING LOAD ERROR:",
            error
        );

        alert(
            "Unable to load booking details."
        );
    }
}

/* =========================================================
   RENDER BOOKING
   ========================================================= */

function renderBooking(booking) {
    window.currentBooking = booking;

    const formattedBookingId =
        formatBookingId(booking.id);

    /* PAGE HEADER */

    const pageSubtitle =
        document.querySelector(
            ".page-subtitle .fw-600"
        );

    if (pageSubtitle) {
        pageSubtitle.textContent =
            formattedBookingId;
    }

    updateStatus(
        booking.status
    );

    /* BOOKING INFORMATION */

    const bookingInfoValues =
        document.querySelectorAll(
            ".info-block .info-value"
        );

    if (bookingInfoValues[0]) {
        bookingInfoValues[0].textContent =
            formattedBookingId;
    }

    if (bookingInfoValues[1]) {
        bookingInfoValues[1].textContent =
            formatDate(
                booking.booking_date
            );
    }

    if (bookingInfoValues[2]) {
        bookingInfoValues[2].textContent =
            formatTime(
                booking.booking_time
            );
    }

    if (bookingInfoValues[3]) {
        bookingInfoValues[3].innerHTML =
            getStatusHTML(
                booking.status
            );
    }

    /* SERVICE DETAILS */

const serviceCard =
    document.querySelectorAll(".glass-card")[1];

if (serviceCard) {
    const serviceValues =
        serviceCard.querySelectorAll(
            ".info-block .info-value"
        );

    if (serviceValues[0]) {
        serviceValues[0].textContent =
            booking.provider_name || "—";
    }

    if (serviceValues[1]) {
        serviceValues[1].textContent =
            booking.service_category || "—";
    }

    if (serviceValues[2]) {
        serviceValues[2].textContent =
            booking.note || "No additional note provided.";
    }

    if (serviceValues[3]) {
        serviceValues[3].textContent =
            "Not specified";
    }

    // Original provider-listed price
    const originalPrice =
        Number(booking.service_price) || 0;

    // Final agreed price, including VAT
    const agreedPrice =
        Number(booking.total_price) || 0;

    const chargeRows =
        serviceCard.querySelectorAll(".charge-row");

    if (chargeRows[0]) {
        setChargeValue(
            chargeRows[0],
            formatCurrency(0)
        );
    }

    if (chargeRows[1]) {
        setChargeValue(
            chargeRows[1],
            formatCurrency(agreedPrice)
        );
    }

    if (chargeRows[2]) {
        setChargeValue(
            chargeRows[2],
            "Included"
        );
    }

       if (chargeRows[3]) {
        setChargeValue(
            chargeRows[3],
            formatCurrency(agreedPrice)
        );
    }

    // PAYMENT INFORMATION
    let paymentInfo = serviceCard.querySelector(
        "#bookingPaymentInfo"
    );

    if (!paymentInfo) {
        paymentInfo = document.createElement("div");
        paymentInfo.id = "bookingPaymentInfo";
        paymentInfo.className = "mt-3 p-3 rounded border";
        serviceCard.querySelector(".card-body").appendChild(paymentInfo);
    }

    const paymentStatus = (
        booking.payment_status || "unpaid"
    ).toLowerCase();

    const paymentMethod = (
        booking.payment_method || ""
    ).toLowerCase();

    let paymentLabel = "Not paid yet";
    let methodLabel = "Not selected";
    let paymentClass = "text-warning";

    if (paymentStatus === "paid") {
        paymentLabel = "Paid";

        methodLabel =
            paymentMethod === "cash"
                ? "Cash"
                : paymentMethod === "khalti"
                    ? "Khalti"
                    : "Payment method not recorded";

        paymentClass = "text-success";

    } else if (paymentStatus === "pending") {
        paymentLabel = "Payment pending";
        methodLabel = paymentMethod || "Khalti";
        paymentClass = "text-warning";

    } else if (paymentStatus === "conflict") {
        paymentLabel = "Payment conflict";
        methodLabel = "Contact OneClick Support";
        paymentClass = "text-danger";
    }

    paymentInfo.innerHTML = `
        <div class="d-flex justify-content-between align-items-center flex-wrap gap-2">
            <strong>Payment Status</strong>
            <span class="${paymentClass} fw-bold">
                ${paymentLabel}
            </span>
        </div>

        <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mt-2">
            <strong>Payment Method</strong>
            <span>${methodLabel}</span>
        </div>
    `;
}

    /* LOCATION */

    const cards =
        document.querySelectorAll(
            ".glass-card"
        );

    cards.forEach(
        function(card) {
            const title =
                card.querySelector(
                    ".card-title-custom"
                );

            if (!title) {
                return;
            }

            if (
                title.textContent
                    .toLowerCase()
                    .includes("location")
            ) {
                const values =
                    card.querySelectorAll(
                        ".info-block .info-value"
                    );

                if (values[0]) {
                    values[0].textContent =
                        booking.address ||
                        "—";
                }

                if (values[1]) {
                    values[1].textContent =
                        "Not available";
                }
            }
        }
    );

   renderInvoice(booking);

// SHOW DOWNLOAD INVOICE ONLY AFTER SUCCESSFUL PAYMENT
const downloadInvoiceButton = document.getElementById(
    "downloadInvoiceBtn"
);

if (downloadInvoiceButton) {
    const isPaid =
        String(booking.payment_status || "").toLowerCase() === "paid";

    downloadInvoiceButton.style.display =
        isPaid ? "inline-block" : "none";

    downloadInvoiceButton.disabled = !isPaid;
}

    // PROCEED TO PAYMENT BUTTON
const paymentButton = document.getElementById(
    "proceedToPaymentBtn"
);

if (paymentButton) {

    const canPay =
        booking.status === "completed" &&
        booking.payment_status !== "paid";

    paymentButton.style.display =
        canPay ? "block" : "none";

    paymentButton.onclick = function() {

        window.location.href =
            `payment.html?booking_id=${encodeURIComponent(booking.id)}`;

    };
}

    renderReviewSection(
        booking
    );

    renderTimeline(
        booking
    );
}

/* =========================================================
   PROVIDER
   ========================================================= */

async function loadProvider(providerId) {
    const token =
        localStorage.getItem(
            "access_token"
        );

    try {
        const response =
            await fetch(
                `${API_BASE}/providers/${providerId}/`,
                {
                    method: "GET",
                    headers: {
                        "Authorization":
                            `Bearer ${token}`,
                        "Content-Type":
                            "application/json"
                    }
                }
            );

        console.log(
            "Provider API status:",
            response.status
        );

        if (!response.ok) {
            console.warn(
                "Provider could not be loaded."
            );

            return;
        }

        const provider =
            await response.json();

        console.log(
            "REAL PROVIDER:",
            provider
        );

        renderProvider(
            provider
        );
    }
    catch (error) {
        console.error(
            "PROVIDER LOAD ERROR:",
            error
        );
    }
}

/* =========================================================
   RENDER PROVIDER
   ========================================================= */

function renderProvider(provider) {
    const providerAvatar =
        document.querySelector(
            ".provider-avatar"
        );

    if (
        providerAvatar &&
        provider.profile_image
    ) {
        const imageUrl =
            resolveMediaUrl(
                provider.profile_image
            );

        providerAvatar.innerHTML =
            `
            <img
                src="${imageUrl}"
                alt="${escapeHTML(
                    provider.full_name ||
                    "Provider"
                )}"
                style="
                    width:100%;
                    height:100%;
                    object-fit:cover;
                    border-radius:50%;
                "
            >
            `;
    }

    const providerCard =
        providerAvatar
            ? providerAvatar.closest(
                ".glass-card"
            )
            : null;

    if (!providerCard) {
        return;
    }

    const heading =
        providerCard.querySelector(
            "h5.mb-1"
        );

    if (heading) {
        heading.innerHTML =
            escapeHTML(
                provider.full_name ||
                "Provider"
            );

        if (provider.verified) {
            heading.innerHTML +=
                `
                <i
                    class="fa-solid fa-circle-check verified-icon"
                    title="Verified Provider">
                </i>
                `;
        }
    }

    const category =
        providerCard.querySelector(
            "h5.mb-1 + p"
        );

    if (category) {
        category.textContent =
            provider.category_name ||
            "Service Provider";
    }

    const rating =
        Number(
            provider.rating || 0
        );

    renderRatingStars(
        providerCard,
        rating
    );

    const statNumbers =
        providerCard.querySelectorAll(
            ".stat-number"
        );

    if (statNumbers[0]) {
        statNumbers[0].textContent =
            provider.completed_jobs !== undefined
                ? provider.completed_jobs
                : "—";
    }

    if (statNumbers[1]) {
        statNumbers[1].textContent =
            provider.experience !== undefined
                ? `${provider.experience} yrs`
                : "—";
    }
}

/* =========================================================
   PROVIDER RATING STARS
   ========================================================= */

function renderRatingStars(
    providerCard,
    rating
) {
    const ratingContainer =
        providerCard.querySelector(
            ".rating-stars"
        );

    if (!ratingContainer) {
        return;
    }

    ratingContainer.innerHTML = "";

    for (
        let i = 1;
        i <= 5;
        i++
    ) {
        const star =
            document.createElement(
                "i"
            );

        if (rating >= i) {
            star.className =
                "fa-solid fa-star";
        }
        else if (
            rating >= i - 0.5
        ) {
            star.className =
                "fa-solid fa-star-half-stroke";
        }
        else {
            star.className =
                "fa-regular fa-star";
        }

        ratingContainer.appendChild(
            star
        );
    }

    const value =
        document.createElement(
            "span"
        );

    value.className =
        "rating-value";

    value.textContent =
        rating.toFixed(1);

    ratingContainer.appendChild(
        value
    );
}

/* =========================================================
   STATUS
   ========================================================= */

function updateStatus(status) {
    const badge =
        document.querySelector(
            ".status-badge"
        );

    if (!badge) {
        return;
    }

    badge.className =
        "status-badge";

    badge.classList.add(
        `status-${status}`
    );

    let icon =
        "fa-circle-info";

    if (status === "pending") {
        icon =
            "fa-clock";
    }
    else if (
        status === "accepted" ||
        status === "completed"
    ) {
        icon =
            "fa-circle-check";
    }
    else if (
        status === "cancelled" ||
        status === "rejected"
    ) {
        icon =
            "fa-circle-xmark";
    }

    badge.innerHTML =
        `
        <i class="fa-solid ${icon}"></i>
        ${capitalize(status)}
        `;
}

/* =========================================================
   STATUS HTML
   ========================================================= */

function getStatusHTML(status) {
    let icon =
        "fa-circle-info";

    if (status === "pending") {
        icon =
            "fa-clock";
    }
    else if (
        status === "accepted" ||
        status === "completed"
    ) {
        icon =
            "fa-circle-check";
    }
    else if (
        status === "cancelled" ||
        status === "rejected"
    ) {
        icon =
            "fa-circle-xmark";
    }

    return `
        <i class="fa-solid ${icon} me-1"></i>
        ${capitalize(status)}
    `;
}

function renderTimeline(booking) {
    const timelineItems = document.querySelectorAll(
        ".timeline-item"
    );

    if (!timelineItems.length) {
        return;
    }

    const status = booking.status;

    // Reset timeline.
    timelineItems.forEach(function(item) {
        item.classList.remove(
            "done",
            "active",
            "cancelled"
        );

        item.style.opacity = "1";
    });

    // Display actual timestamp or fallback text.
    function setTimelineTime(index, timestamp, fallback) {
        const item = timelineItems[index];

        if (!item) return;

        const small = item.querySelector("small");

        if (small) {
            small.textContent = timestamp
                ? formatCreatedAt(timestamp)
                : fallback;
        }
    }

    // Step 1: Booking Requested
    if (timelineItems[0]) {
        timelineItems[0].classList.add("done");
        setTimelineTime(
            0,
            booking.created_at,
            "Time unavailable"
        );
    }

    // Step 2: Provider Accepted
    if (
        status === "accepted" ||
        status === "on_the_way" ||
        status === "in_progress" ||
        status === "completed"
    ) {
        timelineItems[1]?.classList.add("done");

        setTimelineTime(
            1,
            booking.accepted_at,
            "Acceptance time unavailable"
        );
    }

    // Pending
    if (status === "pending") {
        timelineItems[1]?.classList.add("active");

        setTimelineTime(
            1,
            null,
            "Waiting for provider"
        );

        hideFutureTimelineItems(timelineItems, 2);
        return;
    }

    // Accepted
    if (status === "accepted") {
        hideFutureTimelineItems(timelineItems, 2);
        return;
    }

    // Provider travelling to customer
    if (status === "on_the_way") {
        timelineItems[2]?.classList.add("active");

        setTimelineTime(
            2,
            booking.provider_on_way_at,
            "Journey started"
        );

        hideFutureTimelineItems(timelineItems, 3);
        return;
    }

    // Service started
    if (status === "in_progress") {
        timelineItems[2]?.classList.add("done");

        setTimelineTime(
            2,
            booking.provider_on_way_at,
            "Time unavailable"
        );

        timelineItems[3]?.classList.add("done");

        setTimelineTime(
            3,
            booking.started_at,
            "Service started"
        );
setTimelineTime(
    4,
    null,
    "Waiting for service completion"
);
        hideFutureTimelineItems(timelineItems, 4);
        return;
    }

    // Service completed
    if (status === "completed") {
        timelineItems.forEach(function(item) {
            item.classList.add("done");
        });

        setTimelineTime(
            2,
            booking.provider_on_way_at,
            "Time unavailable"
        );

        setTimelineTime(
            3,
            booking.started_at,
            "Time unavailable"
        );

        setTimelineTime(
            4,
            booking.completed_at,
            "Time unavailable"
        );

        return;
    }

    // Cancelled or rejected
    if (
        status === "cancelled" ||
        status === "rejected"
    ) {
        if (timelineItems[1]) {
            timelineItems[1].classList.add("cancelled");

            const title = timelineItems[1].querySelector("h6");

            if (title) {
                title.textContent =
                    status === "cancelled"
                        ? "Booking Cancelled"
                        : "Booking Rejected";
            }

            setTimelineTime(
                1,
                null,
                capitalize(status)
            );
        }

        hideFutureTimelineItems(timelineItems, 2);
    }
}

/* =========================================================
   HIDE FUTURE TIMELINE
   ========================================================= */

function hideFutureTimelineItems(
    items,
    startIndex
) {
    for (
        let i = startIndex;
        i < items.length;
        i++
    ) {
        items[i].style.opacity =
            "0.4";
    }
}

/* =========================================================
   INVOICE
   ========================================================= */

function renderInvoice(booking) {
    const invoiceCard =
        findCardByTitle("Invoice Summary");

    if (!invoiceCard) {
        return;
    }

    const invoiceId =
        invoiceCard.querySelector(".invoice-id");

    if (invoiceId) {
        invoiceId.textContent =
            `Invoice #INV-${String(booking.id).padStart(5, "0")}`;
    }

    // Actual service amount used in the booking invoice
const originalPrice =
    Number(booking.total_price ?? booking.service_price) || 0;

    // Final negotiated price, including VAT
    const agreedPrice =
        Number(booking.total_price) || 0;

    const chargeRows =
        invoiceCard.querySelectorAll(".charge-row");

    // Service amount
    if (chargeRows[0]) {
        setChargeLabel(chargeRows[0], "Service amount");
        setChargeValue(
            chargeRows[0],
            formatCurrency(originalPrice)
        );
    }

    // Agreed service price
    if (chargeRows[1]) {
        setChargeLabel(chargeRows[1], "Agreed service price");
        setChargeValue(
            chargeRows[1],
            formatCurrency(agreedPrice)
        );
    }

    // Visit charge
    if (chargeRows[2]) {
        setChargeLabel(chargeRows[2], "Visit charge");
        setChargeValue(
            chargeRows[2],
            formatCurrency(0)
        );
    }

    // VAT
    if (chargeRows[3]) {
        setChargeLabel(chargeRows[3], "VAT");
        setChargeValue(
            chargeRows[3],
            "Included"
        );
    }

    // Final payable amount
    if (chargeRows[4]) {
        setChargeLabel(chargeRows[4], "Customer pays");
        setChargeValue(
            chargeRows[4],
            formatCurrency(agreedPrice)
        );
    }

    console.log("ONECLICK FINAL INVOICE:", {
        originalPrice,
        agreedPrice,
        visitCharge: 0,
        vat: "Included",
        customerPays: agreedPrice
    });
}

/* =========================================================
   SET CHARGE VALUE
   ========================================================= */

function setChargeValue(
    row,
    value
) {
    const spans =
        row.querySelectorAll(
            "span"
        );

    if (spans.length >= 2) {
        spans[1].textContent =
            value;
    }
}

function setChargeLabel(row, label) {
    const spans = row.querySelectorAll("span");

    if (spans.length >= 2) {
        spans[0].textContent = label;
    }
}

/* =========================================================
   REVIEW SECTION
   ========================================================= */

function renderReviewSection(booking) {
    const existingReview =
        document.querySelector(
            "#existingReview"
        );

    const reviewForm =
        document.querySelector(
            "#reviewForm"
        );

    const notCompletedNotice =
        document.querySelector(
            "#notCompletedNotice"
        );

    if (booking.status !== "completed") {
        if (reviewForm) {
            reviewForm.classList.add(
                "d-none"
            );
        }

        if (existingReview) {
            existingReview.classList.add(
                "d-none"
            );
        }

        if (notCompletedNotice) {
            notCompletedNotice.classList.remove(
                "d-none"
            );

            notCompletedNotice.innerHTML =
                `
                <p class="text-muted mb-0">
                    <i class="fa-solid fa-circle-info me-1"></i>
                    You can review after service completion.
                </p>
                `;
        }

        return;
    }

    if (notCompletedNotice) {
        notCompletedNotice.classList.add(
            "d-none"
        );
    }

    if (reviewForm) {
        reviewForm.classList.add(
            "d-none"
        );
    }

    if (existingReview) {
        existingReview.classList.add(
            "d-none"
        );
    }

    loadReviewForBooking(
        booking
    );
}

/* =========================================================
   LOAD REVIEW
   ========================================================= */

async function loadReviewForBooking(
    booking
) {
    const token =
        localStorage.getItem(
            "access_token"
        );

    if (!token) {
        return;
    }

    try {
        const meResponse =
            await fetch(
                `${API_BASE}/users/me/`,
                {
                    method: "GET",
                    headers: {
                        "Authorization":
                            `Bearer ${token}`,
                        "Content-Type":
                            "application/json"
                    }
                }
            );

        if (meResponse.status === 401) {
            localStorage.removeItem(
                "access_token"
            );

            localStorage.removeItem(
                "refresh_token"
            );

            window.location.href =
                "login.html";

            return;
        }

        if (!meResponse.ok) {
            throw new Error(
                "Unable to load current user."
            );
        }

        const currentUser =
            await meResponse.json();

        console.log(
            "CURRENT USER:",
            currentUser
        );

        const response =
            await fetch(
                `${API_BASE}/reviews/?provider=${booking.provider}`,
                {
                    method: "GET",
                    headers: {
                        "Authorization":
                            `Bearer ${token}`,
                        "Content-Type":
                            "application/json"
                    }
                }
            );

        console.log(
            "Review GET status:",
            response.status
        );

        if (!response.ok) {
            throw new Error(
                `Review request failed: ${response.status}`
            );
        }

        const reviews =
            await response.json();

        console.log(
            "PROVIDER REVIEWS:",
            reviews
        );

       const existingCustomerReview =
    reviews.find(
        function(review) {
            return (
                review.customer_name === currentUser.email &&
                Number(review.booking) === Number(booking.id)
            );
        }
    );

        if (existingCustomerReview) {
            console.log(
                "Existing review found:",
                existingCustomerReview
            );

            renderExistingReview(
                existingCustomerReview
            );

            return;
        }

        showReviewForm(
            booking
        );
    }
    catch (error) {
        console.error(
            "LOAD REVIEW ERROR:",
            error
        );

        showReviewForm(
            booking
        );
    }
}

/* =========================================================
   SHOW REVIEW FORM
   ========================================================= */

function showReviewForm(
    booking
) {
    if (booking.status !== "completed") {
        return;
    }

    const existingReview =
        document.querySelector(
            "#existingReview"
        );

    const reviewForm =
        document.querySelector(
            "#reviewForm"
        );

    if (existingReview) {
        existingReview.classList.add(
            "d-none"
        );
    }

    if (reviewForm) {
        reviewForm.classList.remove(
            "d-none"
        );
    }

    setupReviewForm(
        booking
    );
}

/* =========================================================
   RENDER EXISTING REVIEW
   ========================================================= */

function renderExistingReview(
    review
) {
    const existingReview =
        document.querySelector(
            "#existingReview"
        );

    const reviewForm =
        document.querySelector(
            "#reviewForm"
        );

    if (!existingReview) {
        console.warn(
            "Existing review container not found."
        );

        return;
    }

    if (reviewForm) {
        reviewForm.classList.add(
            "d-none"
        );
    }

    existingReview.classList.remove(
        "d-none"
    );

    const rating =
        Number(
            review.rating || 0
        );

    const starsHTML =
        getReviewStarsHTML(
            rating
        );

    existingReview.innerHTML =
        `
        <div class="mb-2">
            <strong>Your Rating</strong>
        </div>

        <div class="mb-3" style="font-size:1.2rem;">
            ${starsHTML}

            <span class="ms-2 fw-semibold">
                ${rating.toFixed(1)}
            </span>
        </div>

        ${
            review.comment
                ? `
                    <div class="mb-2">
                        <strong>Your Review</strong>
                    </div>

                    <p class="text-muted mb-2">
                        ${escapeHTML(
                            review.comment
                        )}
                    </p>
                `
                : `
                    <p class="text-muted mb-2">
                        You did not leave a written comment.
                    </p>
                `
        }

        <small class="text-muted">
            Reviewed on
            ${formatReviewDate(
                review.created_at
            )}
        </small>
        `;

    console.log(
        "Existing review rendered."
    );
}

/* =========================================================
   REVIEW STAR HTML
   ========================================================= */

function getReviewStarsHTML(
    rating
) {
    let html = "";

    for (
        let i = 1;
        i <= 5;
        i++
    ) {
        if (rating >= i) {
            html +=
                `<i class="fa-solid fa-star"></i>`;
        }
        else {
            html +=
                `<i class="fa-regular fa-star"></i>`;
        }
    }

    return html;
}

/* =========================================================
   REVIEW FORM
   ========================================================= */

function setupReviewForm(
    booking
) {
    if (booking.status !== "completed") {
        return;
    }

    const reviewForm =
        document.querySelector(
            "#reviewForm"
        );

    const starInput =
        document.querySelector(
            "#starInput"
        );

    const reviewText =
        document.querySelector(
            "#reviewText"
        );

    const submitButton =
        document.querySelector(
            "#submitReviewBtn"
        );

    if (!reviewForm) {
        console.warn(
            "Review form not found."
        );

        return;
    }

    if (!submitButton) {
        console.warn(
            "Submit review button not found."
        );

        return;
    }

    if (
        submitButton.dataset.reviewInitialized ===
        "true"
    ) {
        return;
    }

    submitButton.dataset.reviewInitialized =
        "true";

    let stars = [];

    if (starInput) {
        stars =
            Array.from(
                starInput.querySelectorAll(
                    "[data-value]"
                )
            );

        if (!stars.length) {
            stars =
                Array.from(
                    starInput.querySelectorAll(
                        "[data-rating]"
                    )
                );
        }

        if (!stars.length) {
            stars =
                Array.from(
                    starInput.querySelectorAll(
                        "input[type='radio']"
                    )
                );
        }

        if (!stars.length) {
            stars =
                Array.from(
                    starInput.querySelectorAll(
                        "button, i"
                    )
                );
        }
    }

    let selectedRating = 5;

    stars.forEach(
        function(star, index) {
            star.style.cursor =
                "pointer";

            star.addEventListener(
                "click",
                function() {
                    let rating;

                    if (
                        star.dataset &&
                        star.dataset.value
                    ) {
                        rating =
                            Number(
                                star.dataset.value
                            );
                    }
                    else if (
                        star.dataset &&
                        star.dataset.rating
                    ) {
                        rating =
                            Number(
                                star.dataset.rating
                            );
                    }
                    else if (
                        star.value
                    ) {
                        rating =
                            Number(
                                star.value
                            );
                    }
                    else {
                        rating =
                            index + 1;
                    }

                    if (
                        rating >= 1 &&
                        rating <= 5
                    ) {
                        selectedRating =
                            rating;

                        updateSelectedStars(
                            stars,
                            selectedRating
                        );
                    }
                }
            );
        }
    );

    updateSelectedStars(
        stars,
        selectedRating
    );

    submitButton.addEventListener(
        "click",
        async function() {
            const token =
                localStorage.getItem(
                    "access_token"
                );

            if (!token) {
                window.location.href =
                    "login.html";

                return;
            }

            const comment =
                reviewText
                    ? reviewText.value.trim()
                    : "";

            if (
                selectedRating < 1 ||
                selectedRating > 5
            ) {
                alert(
                    "Please select a rating from 1 to 5 stars."
                );

                return;
            }

            submitButton.disabled =
                true;

            submitButton.innerHTML =
                `
                <i class="fa-solid fa-spinner fa-spin me-1"></i>
                Submitting...
                `;

            try {
                const response =
                    await fetch(
                        `${API_BASE}/reviews/`,
                        {
                            method: "POST",
                            headers: {
                                "Authorization":
                                    `Bearer ${token}`,
                                "Content-Type":
                                    "application/json"
                            },
                         body:
    JSON.stringify({
        booking: booking.id,
        rating: selectedRating,
        comment: comment
    })
                        }
                    );

                const data =
                    await response.json();

                console.log(
                    "REVIEW RESPONSE:",
                    response.status,
                    data
                );

                if (
                    response.status === 401
                ) {
                    localStorage.removeItem(
                        "access_token"
                    );

                    localStorage.removeItem(
                        "refresh_token"
                    );

                    window.location.href =
                        "login.html";

                    return;
                }

                if (!response.ok) {
                    const errorMessage =
                        getReviewErrorMessage(
                            data
                        );

                    alert(
                        errorMessage
                    );

                    return;
                }

                console.log(
                    "Review submitted:",
                    data
                );

                alert(
                    "Review submitted successfully!"
                );

                renderExistingReview(
                    data
                );

                if (reviewText) {
                    reviewText.value =
                        "";
                }
            }
            catch (error) {
                console.error(
                    "REVIEW ERROR:",
                    error
                );

                alert(
                    "Something went wrong while submitting your review."
                );
            }
            finally {
                submitButton.disabled =
                    false;

                submitButton.innerHTML =
                    `
                    <i class="fa-solid fa-paper-plane me-1"></i>
                    Submit Review
                    `;
            }
        }
    );
}

/* =========================================================
   REVIEW ERROR MESSAGE
   ========================================================= */

function getReviewErrorMessage(
    data
) {
    if (!data) {
        return "Unable to submit review.";
    }

    if (data.error) {
        return data.error;
    }

    if (data.detail) {
        return data.detail;
    }

    if (data.rating) {
        return Array.isArray(
            data.rating
        )
            ? data.rating[0]
            : data.rating;
    }

    if (data.provider) {
        return Array.isArray(
            data.provider
        )
            ? data.provider[0]
            : data.provider;
    }

    if (data.non_field_errors) {
        return Array.isArray(
            data.non_field_errors
        )
            ? data.non_field_errors[0]
            : data.non_field_errors;
    }

    return "Unable to submit review.";
}

/* =========================================================
   UPDATE REVIEW STARS
   ========================================================= */

function updateSelectedStars(
    stars,
    rating
) {
    stars.forEach(
        function(star, index) {
            const starRating =
                star.dataset && star.dataset.value
                    ? Number(star.dataset.value)
                    : star.dataset && star.dataset.rating
                        ? Number(star.dataset.rating)
                        : star.value
                            ? Number(star.value)
                            : index + 1;

            if (
                star.tagName === "I" ||
                star.tagName === "BUTTON"
            ) {
                if (
                    starRating <= rating
                ) {
                    star.classList.remove(
                        "fa-regular"
                    );

                    star.classList.add(
                        "fa-solid"
                    );
                }
                else {
                    star.classList.remove(
                        "fa-solid"
                    );

                    star.classList.add(
                        "fa-regular"
                    );
                }
            }

            if (
                star.type === "radio"
            ) {
                star.checked =
                    starRating === rating;
            }
        }
    );
}

/* =========================================================
   REVIEW DATE
   ========================================================= */

function formatReviewDate(
    value
) {
    if (!value) {
        return "Unknown date";
    }

    const date =
        new Date(value);

    if (
        Number.isNaN(
            date.getTime()
        )
    ) {
        return "Unknown date";
    }

    return date.toLocaleDateString(
        "en-US",
        {
            year: "numeric",
            month: "long",
            day: "numeric"
        }
    );
}

/* =========================================================
   CANCEL BOOKING
   ========================================================= */

function setupCancelBooking(
    booking
) {
    if (
        booking.status !== "pending" &&
        booking.status !== "accepted"
    ) {
        return;
    }

    const bottomActions =
        document.querySelector(
            ".bottom-actions"
        );

    if (!bottomActions) {
        return;
    }

    if (
        document.querySelector(
            "#cancelBookingBtn"
        )
    ) {
        return;
    }

    const button =
        document.createElement(
            "button"
        );

    button.type =
        "button";

    button.id =
        "cancelBookingBtn";

    button.className =
        "btn btn-outline-danger px-4";

    button.innerHTML =
        `
        <i class="fa-solid fa-xmark me-1"></i>
        Cancel Booking
        `;

    button.addEventListener(
        "click",
        function() {
            cancelBooking(
                booking.id
            );
        }
    );

    bottomActions.appendChild(
        button
    );
}

/* =========================================================
   CANCEL BOOKING API
   ========================================================= */

async function cancelBooking(
    bookingId
) {
    const confirmed =
        confirm(
            "Are you sure you want to cancel this booking?"
        );

    if (!confirmed) {
        return;
    }

    const token =
        localStorage.getItem(
            "access_token"
        );

    try {
        const response =
            await fetch(
                `${API_BASE}/bookings/${bookingId}/`,
                {
                    method: "PATCH",
                    headers: {
                        "Authorization":
                            `Bearer ${token}`,
                        "Content-Type":
                            "application/json"
                    },
                    body:
                        JSON.stringify({
                            status:
                                "cancelled"
                        })
                }
            );

        const data =
            await response.json();

        console.log(
            "Cancel response:",
            data
        );

        if (response.status === 401) {
            localStorage.removeItem(
                "access_token"
            );

            localStorage.removeItem(
                "refresh_token"
            );

            window.location.href =
                "login.html";

            return;
        }

        if (!response.ok) {
            alert(
                data.error ||
                data.detail ||
                "Unable to cancel booking."
            );

            return;
        }

        alert(
            "Booking cancelled successfully."
        );

        window.location.reload();
    }
    catch (error) {
        console.error(
            "CANCEL ERROR:",
            error
        );

        alert(
            "Something went wrong while cancelling the booking."
        );
    }
}

/* =========================================================
   INVOICE BUTTONS
   ========================================================= */


function setupInvoiceButtons() {
    const downloadButton =
        document.querySelector("#downloadInvoiceBtn");

    

    // DOWNLOAD A CLEAN, ONE-PAGE PDF
    if (downloadButton) {
        downloadButton.addEventListener("click", async function () {
            const booking = window.currentBooking || {};

if (
    String(booking.payment_status || "").toLowerCase() !== "paid"
) {
    alert("Invoice download is available only after successful payment.");
    return;
}
            const invoice =
                document.querySelector("#invoiceSection");

            const JsPDF = window.jspdf?.jsPDF;

            if (!invoice || !JsPDF) {
                alert("Invoice PDF could not be generated. Please refresh the page.");
                return;
            }

            try {
                downloadButton.disabled = true;
                downloadButton.innerHTML =
                    '<i class="fa-solid fa-spinner fa-spin me-1"></i> Generating...';

                const pdf = new JsPDF("p", "mm", "a4");

                const pageWidth = 210;
                const margin = 20;
                const contentWidth = pageWidth - margin * 2;

                // White background
                pdf.setFillColor(255, 255, 255);
                pdf.rect(0, 0, 210, 297, "F");

                // CENTERED ONECLICK LOGO
const logo = new Image();
logo.src = "assests/images/logo.png";

await new Promise(resolve => {
    logo.onload = resolve;
    logo.onerror = resolve;
});

if (logo.naturalWidth > 0) {
    const logoWidth = 48;
    const logoHeight =
        (logo.naturalHeight / logo.naturalWidth) * logoWidth;

    pdf.addImage(
        logo,
        "PNG",
        (pageWidth - logoWidth) / 2,
        12,
        logoWidth,
        logoHeight
    );
}

// Centered invoice heading
pdf.setTextColor(30, 30, 30);
pdf.setFont("helvetica", "bold");
pdf.setFontSize(19);
pdf.text("INVOICE", pageWidth / 2, 55, {
    align: "center"
});

                

                const invoiceId =
                    invoice.querySelector(".invoice-id")?.textContent.trim()
                    || "OneClick Invoice";

                pdf.setFont("helvetica", "normal");
                pdf.setFontSize(10);
                pdf.text(invoiceId, margin, 62);

               pdf.text(
    "Invoice Date: " + new Date().toLocaleDateString("en-GB"),
    margin,
    69
);

// BOOKING DETAILS
const booking = window.currentBooking || {};

let detailsY = 83;

pdf.setFont("helvetica", "bold");
pdf.setFontSize(11);
pdf.setTextColor(40, 40, 40);
pdf.text("Booking Details", margin, detailsY);

detailsY += 8;

pdf.setFont("helvetica", "normal");
pdf.setFontSize(10);

const bookingDetails = [
    ["Customer", booking.customer_name || "—"],
    ["Provider", booking.provider_name || "—"],
    ["Service", booking.service_name || booking.service_category || "—"],
    ["Booking Date", booking.booking_date
        ? new Date(booking.booking_date + "T00:00:00")
            .toLocaleDateString("en-GB")
        : "—"]
];

bookingDetails.forEach(([label, value]) => {
    pdf.setTextColor(90, 90, 90);
    pdf.text(label + ":", margin, detailsY);

    pdf.setTextColor(35, 35, 35);
    pdf.text(String(value), margin + 35, detailsY);

    detailsY += 7;
});

// Separator
pdf.setDrawColor(210, 210, 210);
pdf.line(margin, detailsY + 2, pageWidth - margin, detailsY + 2);

                // Invoice table headings
                let y = detailsY + 12;

                pdf.setFont("helvetica", "bold");
                pdf.setFontSize(11);
                pdf.setTextColor(50, 50, 50);

                pdf.text("Description", margin, y);
                pdf.text("Amount", pageWidth - margin, y, {
                    align: "right"
                });

                y += 5;

                pdf.setDrawColor(220, 220, 220);
                pdf.line(margin, y, pageWidth - margin, y);

                // Read actual rendered invoice values
                const rows =
                    invoice.querySelectorAll(".charge-row");

                rows.forEach(function (row) {
                    const spans = row.querySelectorAll("span");

                    if (spans.length < 2) return;

                    const label = spans[0].textContent.trim();
                    const value = spans[1].textContent.trim();

                    y += 12;

                    const isTotal =
                        row.classList.contains("total-row");

                    pdf.setFont(
                        "helvetica",
                        isTotal ? "bold" : "normal"
                    );

                    pdf.setFontSize(isTotal ? 12 : 10);

                    pdf.setTextColor(
                        isTotal ? 37 : 60,
                        isTotal ? 99 : 60,
                        isTotal ? 235 : 60
                    );

                    pdf.text(label, margin, y);

                    pdf.text(
                        value,
                        pageWidth - margin,
                        y,
                        { align: "right" }
                    );

                    if (isTotal) {
                        y += 4;
                        pdf.setDrawColor(37, 99, 235);
                        pdf.line(
                            margin,
                            y,
                            pageWidth - margin,
                            y
                        );
                    }
                });

                // Payment information
                const paymentInfo =
                    document.querySelector("#bookingPaymentInfo");

                if (paymentInfo) {
                    y += 20;

                    pdf.setFont("helvetica", "bold");
                    pdf.setFontSize(11);
                    pdf.setTextColor(40, 40, 40);
                    pdf.text("Payment Information", margin, y);

                    y += 8;

                    const paymentLines =
                        paymentInfo.innerText
                            .split("\n")
                            .map(line => line.trim())
                            .filter(Boolean);

                    pdf.setFont("helvetica", "normal");
                    pdf.setFontSize(10);
                    pdf.setTextColor(70, 70, 70);

                    paymentLines.forEach(function (line) {
                        pdf.text(line, margin, y);
                        y += 6;
                    });
                }

                // Footer
                pdf.setFont("helvetica", "normal");
                pdf.setFontSize(9);
                pdf.setTextColor(130, 130, 130);

                pdf.text(
                    "Thank you for choosing OneClick.",
                    pageWidth / 2,
                    275,
                    { align: "center" }
                );

                pdf.text(
                    "This is a computer-generated invoice.",
                    pageWidth / 2,
                    281,
                    { align: "center" }
                );

                const safeFilename = invoiceId.replace(
                    /[^a-zA-Z0-9-_]/g,
                    "-"
                );

                pdf.save(`${safeFilename}.pdf`);

            } catch (error) {
                console.error("Invoice PDF error:", error);
                alert("Unable to generate invoice. Please try again.");

            } finally {
                downloadButton.disabled = false;
                downloadButton.innerHTML =
                    '<i class="fa-solid fa-download me-1"></i> Download Invoice';
            }
        });
    }

    
}


/* =========================================================
   ROLE-AWARE DASHBOARD LINK
   ========================================================= */

function setupDashboardLink() {
    const dashboardLink = document.querySelector(
        '.navbar a[href="customer-dashboard.html"]'
    );

    if (!dashboardLink) return;

    const user = JSON.parse(
    localStorage.getItem("user") || "{}"
);

const userRole = user.role;

    dashboardLink.href =
        userRole === "provider"
            ? "provider-dashboard.html"
            : "customer-dashboard.html";
}


/* =========================================================
   LOGOUT
   ========================================================= */

function setupLogout() {
    const logoutButton =
        document.querySelector(
            ".btn-logout"
        );

    if (!logoutButton) {
        return;
    }

    logoutButton.addEventListener(
        "click",
        function(event) {
            event.preventDefault();

            localStorage.removeItem(
                "access_token"
            );

            localStorage.removeItem(
                "refresh_token"
            );

            window.location.href =
                "login.html";
        }
    );
}

/* =========================================================
   FIND CARD BY TITLE
   ========================================================= */

function findCardByTitle(
    titleText
) {
    const cards =
        document.querySelectorAll(
            ".glass-card"
        );

    for (
        const card of cards
    ) {
        const title =
            card.querySelector(
                ".card-title-custom"
            );

        if (
            title &&
            title.textContent
                .toLowerCase()
                .includes(
                    titleText.toLowerCase()
                )
        ) {
            return card;
        }
    }

    return null;
}



/* =========================================================
   FORMAT BOOKING ID
   ========================================================= */

function formatBookingId(
    id
) {
    return `#OC-${String(
        id
    ).padStart(5, "0")}`;
}

/* =========================================================
   FORMAT DATE
   ========================================================= */

function formatDate(
    dateString
) {
    if (!dateString) {
        return "—";
    }

    const date =
        new Date(
            `${dateString}T00:00:00`
        );

    if (
        Number.isNaN(
            date.getTime()
        )
    ) {
        return dateString;
    }

    return date.toLocaleDateString(
        "en-US",
        {
            year: "numeric",
            month: "long",
            day: "numeric"
        }
    );
}

/* =========================================================
   FORMAT TIME
   ========================================================= */

function formatTime(
    timeString
) {
    if (!timeString) {
        return "—";
    }

    const parts =
        timeString.split(":");

    if (
        parts.length < 2
    ) {
        return timeString;
    }

    let hours =
        Number(parts[0]);

    const minutes =
        parts[1];

    const period =
        hours >= 12
            ? "PM"
            : "AM";

    hours =
        hours % 12 || 12;

    return `${hours}:${minutes} ${period}`;
}

/* =========================================================
   FORMAT CURRENCY
   ========================================================= */

function formatCurrency(
    value
) {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return "—";
    }

    const number =
        Number(value);

    if (
        Number.isNaN(number)
    ) {
        return "—";
    }

    return `Rs. ${number.toLocaleString(
        "en-IN",
        {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }
    )}`;
}

/* =========================================================
   FORMAT CREATED AT
   ========================================================= */

function formatCreatedAt(
    value
) {
    if (!value) {
        return "Booking requested";
    }

    const date =
        new Date(value);

    if (
        Number.isNaN(
            date.getTime()
        )
    ) {
        return "Booking requested";
    }

    return date.toLocaleString(
        "en-US",
        {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit"
        }
    );
}

/* =========================================================
   RESOLVE MEDIA URL
   ========================================================= */

function resolveMediaUrl(
    url
) {
    if (!url) {
        return "";
    }

    if (
        url.startsWith("http://") ||
        url.startsWith("https://")
    ) {
        return url;
    }

    return `${API_BASE.replace("/api", "")}${url.startsWith("/") ? url : "/" + url}`;
}

/* =========================================================
   CAPITALIZE
   ========================================================= */

function capitalize(
    value
) {
    if (!value) {
        return "Unknown";
    }

    return (
        value.charAt(0).toUpperCase() +
        value.slice(1)
    );
}

/* =========================================================
   ESCAPE HTML
   ========================================================= */

function escapeHTML(
    value
) {
    return String(
        value || ""
    )
        .replace(
            /&/g,
            "&amp;"
        )
        .replace(
            /</g,
            "&lt;"
        )
        .replace(
            />/g,
            "&gt;"
        )
        .replace(
            /"/g,
            "&quot;"
        )
        .replace(
            /'/g,
            "&#039;"
        );
}
