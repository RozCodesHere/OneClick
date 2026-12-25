
from django.core.management.base import BaseCommand

from services.views import expire_overdue_service_requests
from bookings.views import expire_overdue_bookings


class Command(BaseCommand):

    help = "Expire overdue bookings, service requests, and quotations."

    def handle(self, *args, **options):

        expired_bookings = expire_overdue_bookings()

        expired_quotations = expire_overdue_service_requests()

        self.stdout.write(
            self.style.SUCCESS(
                "Expiry check completed successfully."
            )
        )

        self.stdout.write(
            f"Expired bookings: {expired_bookings}"
        )

        self.stdout.write(
            f"Expired quotations: {expired_quotations}"
        )
