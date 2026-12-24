const API_BASE =
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost"
        ? "http://127.0.0.1:8000/api"
        : "https://oneclick-backend-6hk7.onrender.com/api";


document.addEventListener("DOMContentLoaded", async () => {

    const token = localStorage.getItem("access_token");

    const container = document.getElementById("reviewsContainer");
    const averageRating = document.getElementById("averageRating");
    const totalReviews = document.getElementById("totalReviews");

    if (!token) {
        window.location.href = "login.html";
        return;
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[char]);
    }

    async function loadProviderReviews() {

        try {

            // Get provider ID
            const dashboardResponse = await fetch(
                `${API_BASE}/providers/dashboard/`,
                {
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                }
            );

            if (!dashboardResponse.ok) {
                throw new Error("Unable to load provider information.");
            }

            const dashboard = await dashboardResponse.json();
            const providerId = dashboard.provider.id;

            // Load provider reviews
            const response = await fetch(
                `${API_BASE}/reviews/?provider=${providerId}`
            );

            if (!response.ok) {
                throw new Error("Unable to load reviews.");
            }

            const reviews = await response.json();

            displayReviews(reviews);

        } catch (error) {

            console.error("PROVIDER REVIEWS ERROR:", error);

            container.innerHTML = `
                <div class="alert alert-danger">
                    Unable to load your reviews. Please refresh the page.
                </div>
            `;
        }
    }


    function displayReviews(reviews) {

        totalReviews.textContent = reviews.length;

        if (!reviews.length) {

           const fullStar = "\u2605";
const emptyStar = "\u2606";

averageRating.textContent = `0.0 ${fullStar}`;

            container.innerHTML = `
                <div class="empty-reviews">
                    <i class="fas fa-star"></i>
                    <h5>No reviews yet</h5>
                    <p>Customer reviews will appear here.</p>
                </div>
            `;

            return;
        }

        const totalRating = reviews.reduce(
            (sum, review) => sum + Number(review.rating),
            0
        );

        const average = totalRating / reviews.length;

        averageRating.textContent = `${average.toFixed(1)} ${fullStar}`;

        container.innerHTML = reviews.map(review => {

            const rating = Math.max(
                0,
                Math.min(5, Number(review.rating))
            );

            const stars = fullStar.repeat(rating) + emptyStar.repeat(5 - rating);

            const date = new Date(review.created_at).toLocaleDateString();

            return `
                <div class="provider-review">

                    <div class="review-customer">
                        <i class="fas fa-user-circle me-2"></i>
                        ${escapeHTML(review.customer_name || "Customer")}
                    </div>

                    <div class="review-stars">
                        ${stars}
                        <span class="text-muted ms-2">
                            ${rating}/5
                        </span>
                    </div>

                    <p class="review-comment">
                        ${escapeHTML(review.comment || "No written comment.")}
                    </p>

                    <div class="review-date">
                        <i class="far fa-calendar-alt me-1"></i>
                        ${escapeHTML(date)}
                    </div>

                </div>
            `;

        }).join("");
    }


    // Logout
    document.getElementById("logoutBtn")?.addEventListener("click", event => {

        event.preventDefault();

        localStorage.removeItem("access_token");
        localStorage.removeItem("refresh_token");
        localStorage.removeItem("user");

        window.location.href = "login.html";
    });


    loadProviderReviews();

});