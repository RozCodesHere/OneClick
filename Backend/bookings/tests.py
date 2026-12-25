
from datetime import timedelta, time
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone

from users.models import User
from providers.models import ProviderProfile
from services.models import ServiceCategory, Service
from bookings.models import Booking
from bookings.views import expire_overdue_bookings


class BookingExpiryTests(TestCase):

    def setUp(self):
        self.customer = User.objects.create_user(
            email="customer@test.com",
            password="testpassword123",
            role="customer",
        )

        self.provider_user = User.objects.create_user(
            email="provider@test.com",
            password="testpassword123",
            role="provider",
        )

        self.category = ServiceCategory.objects.create(
            name="Test Category",
            slug="test-category",
        )

        self.service = Service.objects.create(
            category=self.category,
            name="Test Service",
            base_price=1000,
            estimated_duration=60,
        )

        self.provider = ProviderProfile.objects.create(
            user=self.provider_user,
            category=self.category,
            experience=2,
            address="Kathmandu",
            hourly_rate=500,
        )

    def create_booking(self, status, booking_date=None):
        return Booking.objects.create(
            customer=self.customer,
            provider=self.provider,
            service=self.service,
            booking_date=(
                booking_date
                if booking_date is not None
                else timezone.localdate() - timedelta(days=1)
            ),
            booking_time=time(12, 0),
            address="Kathmandu",
            total_price=1000,
            status=status,
        )

    @patch("bookings.views.create_notification")
    def test_overdue_pending_and_accepted_bookings_expire(
        self, mock_notification
    ):
        pending = self.create_booking(Booking.PENDING)
        accepted = self.create_booking(Booking.ACCEPTED)

        expire_overdue_bookings()

        pending.refresh_from_db()
        accepted.refresh_from_db()

        self.assertEqual(pending.status, Booking.EXPIRED)
        self.assertEqual(accepted.status, Booking.EXPIRED)
        self.assertEqual(mock_notification.call_count, 4)

    @patch("bookings.views.create_notification")
    def test_future_booking_does_not_expire(self, mock_notification):
        booking = self.create_booking(
            Booking.PENDING,
            booking_date=timezone.localdate() + timedelta(days=2),
        )

        expire_overdue_bookings()

        booking.refresh_from_db()

        self.assertEqual(booking.status, Booking.PENDING)
        mock_notification.assert_not_called()

    @patch("bookings.views.create_notification")
    def test_started_or_finished_bookings_do_not_expire(
        self, mock_notification
    ):
        protected_statuses = [
            Booking.ON_THE_WAY,
            Booking.IN_PROGRESS,
            Booking.COMPLETED,
            Booking.REJECTED,
            Booking.CANCELLED,
        ]

        bookings = [
            self.create_booking(status)
            for status in protected_statuses
        ]

        expire_overdue_bookings()

        for booking, expected_status in zip(bookings, protected_statuses):
            booking.refresh_from_db()

            self.assertEqual(
                booking.status,
                expected_status,
            )

        mock_notification.assert_not_called()