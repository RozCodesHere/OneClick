from datetime import timedelta, time
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone

from users.models import User
from providers.models import ProviderProfile
from services.models import (
    ServiceCategory,
    Service,
    ServiceRequest,
    Quotation,
)
from services.views import expire_overdue_service_requests


class ServiceRequestExpiryTests(TestCase):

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

    def create_request(self, status, preferred_date=None):
        return ServiceRequest.objects.create(
            customer=self.customer,
            service=self.service,
            description="Test service request",
            address="Kathmandu",
            preferred_date=preferred_date,
            preferred_time=time(12, 0),
            status=status,
        )

    def create_quotation(self, request, status):
        return Quotation.objects.create(
            request=request,
            provider=self.provider,
            price=1000,
            status=status,
        )

    @patch("services.views.create_notification")
    def test_overdue_request_and_unanswered_quotations_expire(
        self, mock_notification
    ):
        request = self.create_request(
            ServiceRequest.STATUS_QUOTED,
            timezone.localdate() - timedelta(days=1),
        )

        expirable_statuses = [
            Quotation.STATUS_PENDING,
            Quotation.STATUS_COUNTERED,
            Quotation.STATUS_FINAL,
        ]

        protected_statuses = [
            Quotation.STATUS_ACCEPTED,
            Quotation.STATUS_REJECTED,
        ]

        quotations = [
            self.create_quotation(request, status)
            for status in expirable_statuses + protected_statuses
        ]

        expired_count = expire_overdue_service_requests()

        request.refresh_from_db()

        self.assertEqual(request.status, ServiceRequest.STATUS_EXPIRED)
        self.assertEqual(expired_count, 3)

        for quotation in quotations[:3]:
            quotation.refresh_from_db()
            self.assertEqual(quotation.status, Quotation.STATUS_EXPIRED)

        for quotation, expected_status in zip(
            quotations[3:], protected_statuses
        ):
            quotation.refresh_from_db()
            self.assertEqual(quotation.status, expected_status)

        self.assertEqual(mock_notification.call_count, 4)

    @patch("services.views.create_notification")
    def test_future_request_does_not_expire(self, mock_notification):
        request = self.create_request(
            ServiceRequest.STATUS_PENDING,
            timezone.localdate() + timedelta(days=2),
        )

        quotation = self.create_quotation(
            request,
            Quotation.STATUS_PENDING,
        )

        expire_overdue_service_requests()

        request.refresh_from_db()
        quotation.refresh_from_db()

        self.assertEqual(request.status, ServiceRequest.STATUS_PENDING)
        self.assertEqual(quotation.status, Quotation.STATUS_PENDING)

        mock_notification.assert_not_called()

    @patch("services.views.create_notification")
    def test_24_hour_fallback_expires_old_request(
        self, mock_notification
    ):
        request = self.create_request(
            ServiceRequest.STATUS_PENDING,
        )

        ServiceRequest.objects.filter(pk=request.pk).update(
            created_at=timezone.now() - timedelta(hours=25)
        )

        quotation = self.create_quotation(
            request,
            Quotation.STATUS_PENDING,
        )

        expired_count = expire_overdue_service_requests()

        request.refresh_from_db()
        quotation.refresh_from_db()

        self.assertEqual(request.status, ServiceRequest.STATUS_EXPIRED)
        self.assertEqual(quotation.status, Quotation.STATUS_EXPIRED)
        self.assertEqual(expired_count, 1)
        self.assertEqual(mock_notification.call_count, 2)

    @patch("services.views.create_notification")
    def test_accepted_cancelled_and_completed_requests_do_not_expire(
        self, mock_notification
    ):
        protected_statuses = [
            ServiceRequest.STATUS_ACCEPTED,
            ServiceRequest.STATUS_CANCELLED,
            ServiceRequest.STATUS_COMPLETED,
        ]

        requests = [
            self.create_request(
                status,
                timezone.localdate() - timedelta(days=1),
            )
            for status in protected_statuses
        ]

        expire_overdue_service_requests()

        for request, expected_status in zip(
            requests, protected_statuses
        ):
            request.refresh_from_db()
            self.assertEqual(request.status, expected_status)

        mock_notification.assert_not_called()