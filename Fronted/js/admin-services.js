
const API_BASE =
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost"
        ? "http://127.0.0.1:8000/api"
        : "https://oneclick-backend-6hk7.onrender.com/api";

const ACCESS_TOKEN_KEY = "access_token";
const REFRESH_TOKEN_KEY = "refresh_token";

let allServices = [];
let allProviders = [];


let allCategories = [];

async function loadCategories() {

    const data = await apiRequest("/services/admin/categories/");

    allCategories = Array.isArray(data)
        ? data
        : Array.isArray(data.results)
            ? data.results
            : [];

    renderCategories();
populateServiceCategoryDropdown();
}


function renderCategories() {

    const container = document.getElementById("categoryList");

    if (!container) return;

    if (!allCategories.length) {
        container.innerHTML = `
            <div class="empty-state">
                No categories found.
            </div>
        `;
        return;
    }

    container.innerHTML = allCategories.map(category => `
        <div class="d-flex justify-content-between align-items-center border rounded p-3 mb-2">

            <div>
                <strong>${escapeHTML(category.name)}</strong>
                <div class="text-muted small">
                    ${escapeHTML(category.slug || "")}
                    · ${category.is_active ? "Active" : "Inactive"}
                </div>
            </div>

            <div class="d-flex gap-2">

                <button
                    type="button"
                    class="btn btn-sm btn-outline-primary"
                    onclick="editCategory(${category.id})"
                >
                    Edit
                </button>

                <button
                    type="button"
                    class="btn btn-sm ${category.is_active ? "btn-outline-danger" : "btn-outline-success"}"
                    onclick="toggleCategory(${category.id}, ${!category.is_active})"
                >
                    ${category.is_active ? "Deactivate" : "Activate"}
                </button>

            </div>

        </div>
    `).join("");
}


async function saveCategory(event) {

    event.preventDefault();

    const nameInput = document.getElementById("categoryName");
    const iconInput = document.getElementById("categoryIcon");
    const message = document.getElementById("categoryMessage");

    const name = nameInput.value.trim();
    const icon = iconInput.value.trim();

    if (!name) return;

    try {

        await apiRequest("/services/admin/categories/", {
            method: "POST",
            body: { name, icon }
        });

        message.innerHTML = `
            <div class="alert alert-success">
                Category added successfully.
            </div>
        `;

        nameInput.value = "";
        iconInput.value = "";

        await loadCategories();

    } catch (error) {

        message.innerHTML = `
            <div class="alert alert-danger">
                ${escapeHTML(error.message)}
            </div>
        `;
    }
}


async function editCategory(id) {

    const category = allCategories.find(item => item.id === id);

    if (!category) return;

    const name = prompt("Enter category name:", category.name);

    if (name === null || !name.trim()) return;

    const icon = prompt("Enter icon class:", category.icon || "");

    if (icon === null) return;

    try {

        await apiRequest(`/services/admin/categories/${id}/`, {
            method: "PATCH",
            body: {
                name: name.trim(),
                icon: icon.trim()
            }
        });

        await loadCategories();

        alert("Category updated successfully.");

    } catch (error) {

        alert(error.message);
    }
}


async function toggleCategory(id, isActive) {

    const category = allCategories.find(item => item.id === id);

    if (!category) return;

    const action = isActive ? "activate" : "deactivate";

    if (!confirm(`Are you sure you want to ${action} "${category.name}"?`)) {
        return;
    }

    try {

        await apiRequest(`/services/admin/categories/${id}/`, {
            method: "PATCH",
            body: { is_active: isActive }
        });

        await loadCategories();

        alert(`Category ${action}d successfully.`);

    } catch (error) {

        alert(error.message);
    }
}


document.addEventListener("DOMContentLoaded", async function () {

    try {

        await loadCurrentAdmin();

        await Promise.all([
    loadServices(),
    loadProviders(),
    loadCategories()
]);

renderServices();

const categoryForm = document.getElementById("categoryForm");

if (categoryForm) {
    categoryForm.addEventListener("submit", saveCategory);
}

const newServiceForm = document.getElementById("newServiceForm");

if (newServiceForm) {
    newServiceForm.addEventListener("submit", saveNewService);
}


    } catch (error) {

        console.error("ADMIN SERVICES ERROR:", error);

        const grid = document.getElementById("serviceGrid");

        if (grid) {
            grid.innerHTML = `
                <div class="empty-state">
                    Unable to load services.
                    ${escapeHTML(error.message)}
                </div>
            `;
        }

    }

});



async function apiRequest(url, options = {}) {

    const token = localStorage.getItem(ACCESS_TOKEN_KEY);

    const response = await fetch(
        url.startsWith("http") ? url : `${API_BASE}${url}`,
        {
            method: options.method || "GET",
            headers: {
                "Content-Type": "application/json",
                ...(token ? {
                    Authorization: `Bearer ${token}`
                } : {})
            },
            ...(options.body ? {
                body: JSON.stringify(options.body)
            } : {})
        }
    );

    if (response.status === 401) {

        localStorage.removeItem(ACCESS_TOKEN_KEY);
        localStorage.removeItem(REFRESH_TOKEN_KEY);

        window.location.href = "login.html";

        throw new Error("Authentication expired.");
    }

    if (response.status === 204) {
        return null;
    }

    const text = await response.text();
    const data = text ? JSON.parse(text) : null;

    if (!response.ok) {
        throw new Error(
            data?.detail || "API request failed."
        );
    }

    return data;
}



async function loadCurrentAdmin() {

    const admin = await apiRequest("/users/me/");

    if (!admin || admin.role !== "admin") {

        alert("Administrator access required.");

        window.location.href = "login.html";

        throw new Error("Not an administrator.");

    }

}


async function loadServices() {

    allServices = [];

    let nextUrl = "/services/";

    while (nextUrl) {

        const data = await apiRequest(nextUrl);

        // Support both paginated and non-paginated responses.
        const services = Array.isArray(data)
            ? data
            : Array.isArray(data.results)
                ? data.results
                : [];

        allServices.push(...services);

        // Continue until Django has no more pages.
        nextUrl = Array.isArray(data)
            ? null
            : data.next || null;

    }

    console.log("ALL SERVICES LOADED:", allServices.length);

}

async function loadProviders() {

    const data = await apiRequest("/providers/admin/");

    allProviders = Array.isArray(data)
        ? data
        : Array.isArray(data.results)
            ? data.results
            : [];

}

async function saveNewService(event) {

    event.preventDefault();

    const message = document.getElementById("newServiceMessage");

    const serviceData = {
        name: document.getElementById("newServiceName").value.trim(),
        category: Number(document.getElementById("newServiceCategory").value),
        base_price: Number(document.getElementById("newServicePrice").value),
        estimated_duration: Number(document.getElementById("newServiceDuration").value),
        description: document.getElementById("newServiceDescription").value.trim(),
        is_active: true
    };

    if (
        !serviceData.name ||
        !serviceData.category ||
        !Number.isFinite(serviceData.base_price) ||
        serviceData.base_price < 0 ||
        !Number.isInteger(serviceData.estimated_duration) ||
        serviceData.estimated_duration < 1
    ) {
        message.innerHTML = `
            <div class="alert alert-danger">
                Please enter valid service details.
            </div>
        `;
        return;
    }

    try {

        message.innerHTML = `
            <div class="alert alert-info">Saving service...</div>
        `;

        await apiRequest("/services/admin/", {
            method: "POST",
            body: serviceData
        });

        await loadServices();

        renderServices();

        document.getElementById("newServiceForm").reset();

        message.innerHTML = `
            <div class="alert alert-success">
                Service added successfully!
            </div>
        `;

    } catch (error) {

        console.error("SERVICE CREATION ERROR:", error);

        message.innerHTML = `
            <div class="alert alert-danger">
                ${escapeHTML(error.message)}
            </div>
        `;

    }
}

function renderServices() {

    const grid = document.getElementById("serviceGrid");

    if (!grid) return;

    if (!allServices.length) {
        grid.innerHTML = `
            <div class="empty-state">
                No services available.
            </div>
        `;
        return;
    }

    grid.innerHTML = allServices.map(function (service) {

        const matchingProviders = allProviders.filter(provider => {

    if (!Array.isArray(provider.services)) {
        return false;
    }

    return provider.services.some(
        enrolledService =>
            String(enrolledService.id) === String(service.id)
    );

});

        return `
            <article class="service-card">

                <div class="service-icon">
                    <i class="${getServiceIcon(service.name)}"></i>
                </div>

                <h3>
                    ${escapeHTML(service.name || "Unnamed Service")}
                </h3>

                <div class="service-category">
                    ${escapeHTML(service.category_name || "Uncategorized")}
                </div>

                <div class="service-price">
                    ${formatCurrency(service.base_price)}
                </div>

                <div class="service-meta">
                    ${matchingProviders.length}
                    provider${matchingProviders.length === 1 ? "" : "s"}
enrolled in this service
                </div>

                <div class="service-provider-list">

                    ${
                        matchingProviders.length
                        ? matchingProviders.map(function (provider) {

                            const name = provider.full_name || "Unnamed Provider";

                            const image = provider.profile_image
                                ? normalizeMediaUrl(provider.profile_image)
                                : "";

                            const initials = name
                                .split(" ")
                                .filter(Boolean)
                                .map(part => part[0])
                                .join("")
                                .substring(0, 2)
                                .toUpperCase();

                            return `
                                <div class="service-provider-item">

                                    <div class="service-provider-avatar">

                                        ${
                                            image
                                            ? `
                                                <img
                                                    src="${escapeAttribute(image)}"
                                                    alt="${escapeAttribute(name)}"
                                                    onerror="this.style.display='none'; this.parentElement.textContent='${escapeAttribute(initials)}';"
                                                >
                                            `
                                            : escapeHTML(initials)
                                        }

                                    </div>

                                    <div class="service-provider-info">

                                        <strong>
                                            ${escapeHTML(name)}
                                        </strong>

                                        <small>
    ${escapeHTML(getVerificationLabel(provider.verification_status))}
</small>

                                    </div>

                                   <a
    href="admin-provider-details.html?id=${encodeURIComponent(provider.id)}"
    class="service-provider-view"
    target="_blank"
    rel="noopener noreferrer"
>
    View Details
</a>

                                </div>
                            `;

                        }).join("")
                        : `
                            <div class="service-no-providers">
                                No providers enrolled in this service.
                            </div>
                        `
                    }

                </div>

            </article>
        `;

    }).join("");

}

function populateServiceCategoryDropdown() {

    const select = document.getElementById("newServiceCategory");

    if (!select) return;

    const activeCategories = allCategories.filter(
        category => category.is_active
    );

    select.innerHTML = `
        <option value="">Select category</option>
        ${activeCategories.map(category => `
            <option value="${category.id}">
                ${escapeHTML(category.name)}
            </option>
        `).join("")}
    `;
}




function getServiceIcon(name = "") {

    const value = name.toLowerCase();

    if (
        value.includes("clean") ||
        value.includes("carpet")
    ) return "fa-solid fa-broom";

    if (value.includes("electric")) return "fa-solid fa-bolt";

    if (value.includes("plumb")) return "fa-solid fa-faucet";

    if (
        value.includes("car") ||
        value.includes("vehicle")
    ) return "fa-solid fa-car";

    if (
        value.includes("bike") ||
        value.includes("motorcycle")
    ) return "fa-solid fa-motorcycle";

    if (value.includes("paint")) return "fa-solid fa-paint-roller";

    if (value.includes("repair")) return "fa-solid fa-screwdriver-wrench";

    return "fa-solid fa-house";
}



function getVerificationLabel(status) {

    const labels = {
        approved: "Verified Provider",
        pending: "Pending Verification",
        rejected: "Rejected"
    };

    return labels[status] || "Unknown Status";

}


function formatCurrency(value) {

    return "Rs. " + Number(value || 0).toLocaleString("en-IN");

}


function escapeHTML(value) {

    return String(value).replace(/[&<>"']/g, function (character) {

        return {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        }[character];

    });

}

function normalizeMediaUrl(url) {

    if (!url) return "";

    // Keep absolute URLs unchanged.
    if (/^https?:\/\//i.test(url)) {
        return url;
    }

    // Convert relative media paths to the backend URL.
    const cleanPath = String(url).replace(/^\/+/, "");

    return `${API_BASE.replace("/api", "")}/${cleanPath}`;
}
function escapeAttribute(value) {

    return String(value ?? "").replace(/[&<>"']/g, function (character) {

        return {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        }[character];

    });

}