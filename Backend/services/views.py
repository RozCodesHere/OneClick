from datetime import datetime, timedelta

from django.db.models import Q
from django.utils import timezone

from notifications.models import Notification
from notifications.services import create_notification
from providers.models import ProviderProfile, ProviderKYC

from rest_framework import generics, serializers, status
from rest_framework.response import Response
from rest_framework.generics import ListAPIView, RetrieveAPIView
from rest_framework.permissions import IsAuthenticated

from .models import (
    Service,
    ServiceCategory,
    ServiceRequest,
    Quotation,
    ProviderService,
    Message,
)

from .serializers import (
    ServiceCategorySerializer,
    ServiceSerializer,
    ServiceRequestSerializer,
    QuotationSerializer,
    ProviderServiceSerializer,
    MessageSerializer,
)




def expire_overdue_service_requests():
    """
    Expire overdue service requests and their unanswered quotations.

    Deadline:
    - Preferred date + preferred time, when both are provided.
    - Otherwise, 24 hours after request creation.
    """

    current_datetime = timezone.now()

    active_request_statuses = [
        ServiceRequest.STATUS_PENDING,
        ServiceRequest.STATUS_QUOTED,
    ]

    expirable_quotation_statuses = [
        Quotation.STATUS_PENDING,
        Quotation.STATUS_COUNTERED,
        Quotation.STATUS_FINAL,
    ]

    overdue_requests = ServiceRequest.objects.filter(
        status__in=active_request_statuses
    ).select_related(
        "customer",
        "service",
    ).prefetch_related(
        "quotations__provider__user"
    )

    expired_count = 0

    for service_request in overdue_requests:

        if (
            service_request.preferred_date
            and service_request.preferred_time
        ):
            deadline = timezone.make_aware(
                datetime.combine(
                    service_request.preferred_date,
                    service_request.preferred_time,
                ),
                timezone.get_current_timezone(),
            )
        else:
            deadline = (
                service_request.created_at
                + timedelta(hours=24)
            )

        if current_datetime < deadline:
            continue

        service_request.status = ServiceRequest.STATUS_EXPIRED
        service_request.save(update_fields=["status"])

        # Notify the customer.
        create_notification(
            recipient=service_request.customer,
            title="Service Request Expired",
            message=(
                f"Your service request #{service_request.id} "
                "has expired because its deadline has passed."
            ),
            notification_type=Notification.QUOTATION,
            event_key=(
                f"service-request:{service_request.id}:expired:customer"
            ),
        )

        # Expire only unanswered quotations.
        quotations = service_request.quotations.filter(
            status__in=expirable_quotation_statuses
        ).select_related(
            "provider__user"
        )

        for quotation in quotations:

            quotation.status = Quotation.STATUS_EXPIRED
            quotation.save(update_fields=["status"])

            create_notification(
                recipient=quotation.provider.user,
                title="Quotation Expired",
                message=(
                    f"Your quotation #{quotation.id} for service "
                    f"request #{service_request.id} has expired."
                ),
                notification_type=Notification.QUOTATION,
                event_key=f"quotation:{quotation.id}:expired:provider",
            )

            expired_count += 1

    return expired_count



# =========================================================
# SERVICE CATEGORY
# =========================================================

class ServiceCategoryListView(ListAPIView):

    queryset = ServiceCategory.objects.filter(
        is_active=True
    ).order_by("name")

    serializer_class = ServiceCategorySerializer



class AdminServiceCategoryListCreateView(generics.ListCreateAPIView):

    serializer_class = ServiceCategorySerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        if self.request.user.role != "admin":
            return ServiceCategory.objects.none()

        return ServiceCategory.objects.all().order_by("name")

    def perform_create(self, serializer):
        if self.request.user.role != "admin":
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Admin access required.")

        serializer.save()


class AdminServiceCategoryDetailView(generics.RetrieveUpdateDestroyAPIView):

    queryset = ServiceCategory.objects.all()
    serializer_class = ServiceCategorySerializer
    permission_classes = [IsAuthenticated]

    def check_admin(self):
        if self.request.user.role != "admin":
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Admin access required.")

    def retrieve(self, request, *args, **kwargs):
        self.check_admin()
        return super().retrieve(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        self.check_admin()
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        self.check_admin()
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        self.check_admin()

        category = self.get_object()

        if category.services.exists():
            return Response(
                {
                    "detail": "This category contains services. Deactivate it instead of deleting it."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        category.delete()

        return Response(status=status.HTTP_204_NO_CONTENT)

# =========================================================
# SERVICE LIST
# =========================================================

class ServiceListView(ListAPIView):

    serializer_class = ServiceSerializer

    def get_queryset(self):

        queryset = Service.objects.filter(
            is_active=True
        )

        search = self.request.query_params.get(
            "search"
        )

        category = self.request.query_params.get(
            "category"
        )

        if search:

            queryset = queryset.filter(
                Q(name__icontains=search)
                | Q(description__icontains=search)
            )

        if category:

            queryset = queryset.filter(
                category_id=category
            )

        return queryset

# =========================================================
# ADMIN SERVICE CREATE
# =========================================================

class AdminServiceCreateView(generics.CreateAPIView):

    serializer_class = ServiceSerializer
    permission_classes = [IsAuthenticated]

    def perform_create(self, serializer):

        if self.request.user.role != "admin":
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Admin access required.")

        category = serializer.validated_data["category"]

        if not category.is_active:
            raise serializers.ValidationError({
                "category": "Cannot add a service to an inactive category."
            })

        serializer.save()


# =========================================================
# SERVICE DETAIL
# =========================================================

class ServiceDetailView(RetrieveAPIView):

    queryset = Service.objects.filter(
        is_active=True
    )

    serializer_class = ServiceSerializer


# =========================================================
# CUSTOMER SERVICE REQUESTS
# =========================================================

class ServiceRequestListCreateView(
    generics.ListCreateAPIView
):

    serializer_class = ServiceRequestSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):

        expire_overdue_service_requests()

        return ServiceRequest.objects.filter(
            customer=self.request.user
        )
    def perform_create(self, serializer):

        # Save the customer's service request.
        service_request = serializer.save(
            customer=self.request.user
        )

        # Find approved, available providers who offer this service.
        eligible_providers = ProviderProfile.objects.filter(
            verification_status=ProviderProfile.APPROVED,
            available=True,
            provider_services__service=service_request.service,
            provider_services__is_active=True,
            provider_services__service__is_active=True,
        ).select_related(
            "user"
        ).distinct()

        # Notify each eligible provider.
        for provider in eligible_providers:

            create_notification(
                recipient=provider.user,
                title="New Service Request",
                message=(
                    f"A new service request for "
                    f"{service_request.service.name} is available."
                ),
                notification_type=Notification.QUOTATION,
                event_key=(
                    f"service-request:{service_request.id}:"
                    f"new:provider:{provider.id}"
                ),
            )



class ServiceRequestDeleteView(generics.RetrieveDestroyAPIView):

    serializer_class = ServiceRequestSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return ServiceRequest.objects.filter(
            customer=self.request.user
        )

    def destroy(self, request, *args, **kwargs):
        service_request = self.get_object()

        if str(service_request.status).lower() != "cancelled":
            return Response(
                {
                    "detail": "Only cancelled service requests can be deleted."
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        service_request.delete()

        return Response(status=status.HTTP_204_NO_CONTENT)


# =========================================================
# CANCEL CUSTOMER SERVICE REQUEST
# =========================================================

class ServiceRequestCancelView(generics.UpdateAPIView):

    serializer_class = ServiceRequestSerializer
    permission_classes = [IsAuthenticated]
    http_method_names = ["patch", "options", "head"]

    def get_queryset(self):
        return ServiceRequest.objects.filter(
            customer=self.request.user
        )

    def patch(self, request, *args, **kwargs):
        service_request = self.get_object()
         # Check whether the request has expired.
        expire_overdue_service_requests()
        service_request.refresh_from_db()
        if service_request.status not in [
            ServiceRequest.STATUS_PENDING,
            ServiceRequest.STATUS_QUOTED,
        ]:
            return Response(
                {
                    "detail": (
                        "Only pending or quoted requests "
                        "can be cancelled."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        service_request.status = ServiceRequest.STATUS_CANCELLED
        service_request.save(update_fields=["status"])

        return Response(
            {
                "detail": "Service request cancelled successfully.",
                "id": service_request.id,
                "status": service_request.status,
            },
            status=status.HTTP_200_OK,
        )


# =========================================================
# PROVIDER SERVICE MANAGEMENT
# =========================================================

class ProviderServiceListCreateView(
    generics.ListCreateAPIView
):

    serializer_class = ProviderServiceSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):

        if self.request.user.role != "provider":
            return ProviderService.objects.none()

        try:
            provider = self.request.user.provider_profile
        except Exception:
            return ProviderService.objects.none()

        return ProviderService.objects.filter(
            provider=provider
        ).select_related(
            "service",
            "service__category",
        )

    def perform_create(self, serializer):

        if self.request.user.role != "provider":
            raise serializers.ValidationError(
                "Only providers can manage services."
            )

        try:
            provider = self.request.user.provider_profile
        except Exception:
            raise serializers.ValidationError(
                "Provider profile not found."
            )

        service = serializer.validated_data["service"]

        if not service.is_active:
            raise serializers.ValidationError(
                "This service is currently inactive."
            )

        if service.category_id != provider.category_id:
            raise serializers.ValidationError(
                "You can only add services from your provider category."
            )

        if ProviderService.objects.filter(
            provider=provider,
            service=service
        ).exists():

            raise serializers.ValidationError(
                "You already offer this service."
            )

        serializer.save(
            provider=provider
        )


class ProviderServiceDetailView(
    generics.RetrieveUpdateDestroyAPIView
):

    serializer_class = ProviderServiceSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):

        if self.request.user.role != "provider":
            return ProviderService.objects.none()

        try:
            provider = self.request.user.provider_profile
        except Exception:
            return ProviderService.objects.none()

        return ProviderService.objects.filter(
            provider=provider
        ).select_related(
            "service",
            "service__category",
        )

    def perform_update(self, serializer):

        if "service" in serializer.validated_data:

            service = serializer.validated_data["service"]

            if not service.is_active:
                raise serializers.ValidationError(
                    "This service is currently inactive."
                )

            provider = self.request.user.provider_profile

            if service.category_id != provider.category_id:
                raise serializers.ValidationError(
                    "You can only use services from your provider category."
                )

        serializer.save()

# =========================================================
# PROVIDER SERVICE REQUESTS
# =========================================================

class ProviderServiceRequestListView(
    generics.ListAPIView
):

    serializer_class = ServiceRequestSerializer

    permission_classes = [
        IsAuthenticated
    ]

    def get_queryset(self):

        expire_overdue_service_requests()

        user = self.request.user

        # Only providers can see provider requests
        if user.role != "provider":

            return ServiceRequest.objects.none()

        provider = getattr(
            user,
            "provider_profile",
            None
        )

        # Provider profile must exist
        if not provider:

            return ServiceRequest.objects.none()

        # Provider must be verified
        if provider.verification_status != provider.APPROVED:

            return ServiceRequest.objects.none()

        # Provider must be available
        if not provider.available:

            return ServiceRequest.objects.none()

        # Provider sees requests matching their service category
        return ServiceRequest.objects.filter(
            service__provider_services__provider=provider,
            service__provider_services__is_active=True,
            service__provider_services__service__is_active=True,
            status__in=[
                ServiceRequest.STATUS_PENDING,
                ServiceRequest.STATUS_QUOTED,
            ],
        ).distinct()


# =========================================================
# QUOTATION LIST + CREATE
# =========================================================

class QuotationListCreateView(
    generics.ListCreateAPIView
):

    serializer_class = QuotationSerializer

    permission_classes = [
        IsAuthenticated
    ]

    def get_queryset(self):
        expire_overdue_service_requests()
        user = self.request.user

        # -------------------------------------------------
        # PROVIDER
        # -------------------------------------------------

        if user.role == "provider":

            provider = getattr(
                user,
                "provider_profile",
                None
            )

            if not provider:

                return Quotation.objects.none()

            return Quotation.objects.filter(
                provider=provider
            )

        # -------------------------------------------------
        # CUSTOMER
        # -------------------------------------------------

        if user.role == "customer":

            return Quotation.objects.filter(
                request__customer=user
            )

        # -------------------------------------------------
        # OTHER ROLES
        # -------------------------------------------------

        return Quotation.objects.none()

    def perform_create(self, serializer):

        expire_overdue_service_requests()
        user = self.request.user

        # -------------------------------------------------
        # ONLY PROVIDERS CAN CREATE QUOTATIONS
        # -------------------------------------------------

        if user.role != "provider":

            raise serializers.ValidationError(
                "Only providers can send quotations."
            )

        # -------------------------------------------------
        # GET PROVIDER PROFILE
        # -------------------------------------------------

        provider = getattr(
            user,
            "provider_profile",
            None
        )

        if not provider:

            raise serializers.ValidationError(
                "Provider profile not found."
            )

        # -------------------------------------------------
        # PROVIDER MUST BE VERIFIED
        # -------------------------------------------------

        if provider.verification_status != provider.APPROVED:

            raise serializers.ValidationError(
                "Only verified providers can send quotations."
            )

  # Provider must also have approved KYC.
        kyc_approved = ProviderKYC.objects.filter(
            provider=provider,
            status=ProviderKYC.APPROVED,
        ).exists()

        if not kyc_approved:

            raise serializers.ValidationError(
                "Your identity verification must be approved before sending quotations."
            )

        # -------------------------------------------------
        # PROVIDER MUST BE AVAILABLE
        # -------------------------------------------------

        if not provider.available:

            raise serializers.ValidationError(
                "You must be available to send quotations."
            )

        # -------------------------------------------------
        # GET SERVICE REQUEST
        # -------------------------------------------------

        service_request = (
            serializer.validated_data["request"]
        )
        service_request.refresh_from_db()
        # -------------------------------------------------
        # REQUEST MUST BE AVAILABLE
        # -------------------------------------------------

        if service_request.status not in [
            ServiceRequest.STATUS_PENDING,
            ServiceRequest.STATUS_QUOTED,
        ]:

            raise serializers.ValidationError(
                "This service request is no longer available."
            )

        # -------------------------------------------------
        # PROVIDER CATEGORY MUST MATCH
        # -------------------------------------------------

        if (
            service_request.service.category
            != provider.category
        ):

            raise serializers.ValidationError(
                "You cannot quote for this service request."
            )

        # -------------------------------------------------
        # PREVENT DUPLICATE QUOTATION
        # -------------------------------------------------

        if Quotation.objects.filter(
            request=service_request,
            provider=provider,
        ).exists():

            raise serializers.ValidationError(
                "You have already sent a quotation for this request."
            )

        # -------------------------------------------------
        # CREATE QUOTATION
        # -------------------------------------------------

        quotation = serializer.save(
            provider=provider
        )

        # -------------------------------------------------
        # CHANGE REQUEST STATUS
        # -------------------------------------------------

        service_request.status = (
            ServiceRequest.STATUS_QUOTED
        )

        service_request.save(
            update_fields=["status"]
        )

                # Notify customer that a provider sent a quotation.
        create_notification(
            recipient=service_request.customer,
            title="New Quotation Received",
            message=(
                f"A provider has sent a quotation for your "
                f"service request #{service_request.id}."
            ),
            notification_type=Notification.QUOTATION,
            event_key=f"quotation:{quotation.id}:sent:customer",
        )




# =========================================================
# ACCEPT QUOTATION
# =========================================================


class QuotationAcceptView(generics.UpdateAPIView):

    serializer_class = QuotationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):

        user = self.request.user

        if user.role != "customer":
            return Quotation.objects.none()

        return Quotation.objects.filter(
            request__customer=user
        )

    def update(self, request, *args, **kwargs):

        quotation = self.get_object()

        # Check expiry before accepting.
        expire_overdue_service_requests()
        quotation.refresh_from_db()

        if quotation.status == Quotation.STATUS_EXPIRED:
            return Response(
                {"detail": "This quotation has expired and cannot be accepted."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if quotation.status == Quotation.STATUS_REJECTED:
            return Response(
                {"detail": "This quotation has already been rejected."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if quotation.status == Quotation.STATUS_ACCEPTED:
            return Response(
                {"detail": "This quotation is already accepted."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if quotation.status not in [
            Quotation.STATUS_PENDING,
            Quotation.STATUS_COUNTERED,
            Quotation.STATUS_FINAL,
        ]:
            return Response(
                {"detail": "Only pending or final quotations can be accepted."},
                status=status.HTTP_400_BAD_REQUEST
            )

        service_request = quotation.request

        # Provider must remain verified.
        provider = quotation.provider

        if provider.verification_status != ProviderProfile.APPROVED:
            return Response(
                {"detail": "This provider is no longer verified."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Provider KYC must be approved.
        kyc_approved = ProviderKYC.objects.filter(
            provider=provider,
            status=ProviderKYC.APPROVED,
        ).exists()

        if not kyc_approved:
            return Response(
                {"detail": "This provider's identity verification is not approved."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Accept customer's counter-price when available.
        if (
            quotation.status == Quotation.STATUS_COUNTERED
            and quotation.counter_price is not None
        ):
            quotation.price = quotation.counter_price

        quotation.status = Quotation.STATUS_ACCEPTED

        quotation.save(
            update_fields=["price", "status"]
        )

        # Reject competing quotations.
        Quotation.objects.filter(
            request=service_request
        ).exclude(
            id=quotation.id
        ).update(
            status=Quotation.STATUS_REJECTED
        )

        # Update service request status.
        service_request.status = ServiceRequest.STATUS_ACCEPTED
        service_request.save(update_fields=["status"])
                # Notify provider that customer accepted the quotation.
        create_notification(
            recipient=quotation.provider.user,
            title="Quotation Accepted",
            message=(
                f"The customer accepted your quotation "
                f"#{quotation.id} for service request "
                f"#{service_request.id}."
            ),
            notification_type=Notification.QUOTATION,
            event_key=f"quotation:{quotation.id}:accepted:provider",
        )

        serializer = self.get_serializer(quotation)

        return Response(
            serializer.data,
            status=status.HTTP_200_OK
        )



# =========================================================
# PROVIDER ACCEPT CUSTOMER COUNTER-OFFER
# =========================================================


class ProviderQuotationAcceptView(generics.UpdateAPIView):

    serializer_class = QuotationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):

        user = self.request.user

        if user.role != "provider":
            return Quotation.objects.none()

        return Quotation.objects.filter(
            provider__user=user
        )

    def update(self, request, *args, **kwargs):

        quotation = self.get_object()

        # Check expiry before accepting.
        expire_overdue_service_requests()
        quotation.refresh_from_db()

        if quotation.status == Quotation.STATUS_EXPIRED:
            return Response(
                {"detail": "This quotation has expired and cannot be accepted."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if quotation.status != Quotation.STATUS_COUNTERED:
            return Response(
                {"detail": "This quotation is not awaiting provider acceptance."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if quotation.counter_price is None:
            return Response(
                {"detail": "Customer counter-price is missing."},
                status=status.HTTP_400_BAD_REQUEST
            )

        service_request = quotation.request

        # Provider must remain fully verified.
        provider = quotation.provider

        if provider.verification_status != ProviderProfile.APPROVED:
            return Response(
                {"detail": "Your provider application is not approved."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Check provider KYC.
        kyc_approved = ProviderKYC.objects.filter(
            provider=provider,
            status=ProviderKYC.APPROVED,
        ).exists()

        if not kyc_approved:
            return Response(
                {"detail": "Your KYC verification is not approved."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Accept the customer's counter-price.
        quotation.price = quotation.counter_price
        quotation.status = Quotation.STATUS_ACCEPTED

        quotation.save(
            update_fields=["price", "status"]
        )

        # Reject competing quotations.
        Quotation.objects.filter(
            request=service_request
        ).exclude(
            id=quotation.id
        ).update(
            status=Quotation.STATUS_REJECTED
        )

        # Update the service request.
        service_request.status = ServiceRequest.STATUS_ACCEPTED
        service_request.save(update_fields=["status"])
                # Notify customer that provider accepted the counter-offer.
        create_notification(
            recipient=service_request.customer,
            title="Counter-Offer Accepted",
            message=(
                f"The provider accepted your counter-offer "
                f"for service request #{service_request.id}."
            ),
            notification_type=Notification.QUOTATION,
            event_key=f"quotation:{quotation.id}:counter-accepted:customer",
        )

        serializer = self.get_serializer(quotation)

        return Response(
            serializer.data,
            status=status.HTTP_200_OK
        )



# =========================================================
# REJECT QUOTATION
# =========================================================


class QuotationRejectView(generics.UpdateAPIView):

    serializer_class = QuotationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):

        user = self.request.user

        if user.role != "customer":
            return Quotation.objects.none()

        return Quotation.objects.filter(
            request__customer=user
        )

    def update(self, request, *args, **kwargs):

        quotation = self.get_object()

        # Check expiry before rejection.
        expire_overdue_service_requests()
        quotation.refresh_from_db()

        if quotation.status == Quotation.STATUS_EXPIRED:
            return Response(
                {"detail": "This quotation has expired and cannot be rejected."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if quotation.status == Quotation.STATUS_ACCEPTED:
            return Response(
                {"detail": "An accepted quotation cannot be rejected."},
                status=status.HTTP_400_BAD_REQUEST
            )

        if quotation.status == Quotation.STATUS_REJECTED:
            return Response(
                {"detail": "This quotation is already rejected."},
                status=status.HTTP_400_BAD_REQUEST
            )

        quotation.status = Quotation.STATUS_REJECTED
        quotation.save(update_fields=["status"])
                # Notify provider that customer rejected the quotation.
        create_notification(
            recipient=quotation.provider.user,
            title="Quotation Rejected",
            message=(
                f"The customer rejected your quotation "
                f"#{quotation.id} for service request "
                f"#{quotation.request_id}."
            ),
            notification_type=Notification.QUOTATION,
            event_key=f"quotation:{quotation.id}:rejected:provider",
        )

        serializer = self.get_serializer(quotation)

        return Response(
            serializer.data,
            status=status.HTTP_200_OK
        )



# =========================================================
# CUSTOMER COUNTER-OFFER
# =========================================================

class QuotationCounterOfferView(
    generics.UpdateAPIView
):

    serializer_class = QuotationSerializer

    permission_classes = [
        IsAuthenticated
    ]

    def get_queryset(self):

        user = self.request.user

        # Only customers can make counter-offers
        if user.role != "customer":

            return Quotation.objects.none()

        return Quotation.objects.filter(
            request__customer=user
        )

    def update(
        self,
        request,
        *args,
        **kwargs
    ):

        quotation = self.get_object()
        expire_overdue_service_requests()
        quotation.refresh_from_db()

        if quotation.status == Quotation.STATUS_EXPIRED:
            return Response(
                {"detail": "This quotation has expired. You cannot make a counter-offer."},
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # ONLY PENDING QUOTATIONS
        # -------------------------------------------------

        if quotation.status != Quotation.STATUS_PENDING:

            return Response(
                {
                    "detail": (
                        "Only pending quotations "
                        "can receive a counter-offer."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # ONLY ONE COUNTER-OFFER
        # -------------------------------------------------

        if quotation.counter_price is not None:

            return Response(
                {
                    "detail": (
                        "You have already made "
                        "a counter-offer for this quotation."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # GET COUNTER DATA
        # -------------------------------------------------

        counter_price = request.data.get(
            "counter_price"
        )

        counter_message = request.data.get(
            "counter_message",
            ""
        )

        # -------------------------------------------------
        # VALIDATE PRICE
        # -------------------------------------------------

        if counter_price in [None, ""]:

            return Response(
                {
                    "detail": (
                        "Counter price is required."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        try:

            counter_price = float(
                counter_price
            )

        except (TypeError, ValueError):

            return Response(
                {
                    "detail": (
                        "Counter price must be a valid number."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # PRICE MUST BE POSITIVE
        # -------------------------------------------------

        if counter_price <= 0:

            return Response(
                {
                    "detail": (
                        "Counter price must be greater than zero."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # SAVE COUNTER-OFFER
        # -------------------------------------------------

        quotation.counter_price = (
            counter_price
        )

        quotation.counter_message = str(
            counter_message
        ).strip()

        quotation.status = (
            Quotation.STATUS_COUNTERED
        )

        quotation.save(
            update_fields=[
                "counter_price",
                "counter_message",
                "status",
            ]
        )

                # Notify provider about customer's counter-offer.
        create_notification(
            recipient=quotation.provider.user,
            title="Customer Counter-Offer",
            message=(
                f"The customer made a counter-offer for "
                f"quotation #{quotation.id}. "
                f"Counter price: Rs. {quotation.counter_price}."
            ),
            notification_type=Notification.QUOTATION,
            event_key=f"quotation:{quotation.id}:countered:provider",
        )

        # -------------------------------------------------
        # RETURN UPDATED QUOTATION
        # -------------------------------------------------

        serializer = self.get_serializer(
            quotation
        )

        return Response(
            serializer.data,
            status=status.HTTP_200_OK
        )


# =========================================================
# PROVIDER FINAL OFFER
# =========================================================

class QuotationFinalOfferView(
    generics.UpdateAPIView
):

    serializer_class = QuotationSerializer

    permission_classes = [
        IsAuthenticated
    ]

    def get_queryset(self):

        user = self.request.user

        # Only providers can send final offers
        if user.role != "provider":

            return Quotation.objects.none()

        provider = getattr(
            user,
            "provider_profile",
            None
        )

        if not provider:

            return Quotation.objects.none()

        return Quotation.objects.filter(
            provider=provider
        )

    def update(
        self,
        request,
        *args,
        **kwargs
    ):

        quotation = self.get_object()
        expire_overdue_service_requests()
        quotation.refresh_from_db()

        if quotation.status == Quotation.STATUS_EXPIRED:
            return Response(
                {"detail": "This quotation has expired. You cannot send a final offer."},
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # ONLY COUNTERED QUOTATIONS
        # -------------------------------------------------

        if quotation.status != Quotation.STATUS_COUNTERED:

            return Response(
                {
                    "detail": (
                        "Only countered quotations "
                        "can receive a final offer."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # GET FINAL PRICE
        # -------------------------------------------------

        final_price = request.data.get(
            "final_price"
        )

        final_message = request.data.get(
            "final_message",
            ""
        )

        # -------------------------------------------------
        # VALIDATE PRICE
        # -------------------------------------------------

        if final_price in [None, ""]:

            return Response(
                {
                    "detail": (
                        "Final price is required."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        try:

            final_price = float(
                final_price
            )

        except (TypeError, ValueError):

            return Response(
                {
                    "detail": (
                        "Final price must be a valid number."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        # -------------------------------------------------
        # PRICE MUST BE POSITIVE
        # -------------------------------------------------

        if final_price <= 0:

            return Response(
                {
                    "detail": (
                        "Final price must be greater than zero."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST
            )



        # -------------------------------------------------
        # SAVE FINAL OFFER
        # -------------------------------------------------

        quotation.price = (
            final_price
        )

        quotation.final_message = str(
            final_message
        ).strip()

        quotation.status = (
            Quotation.STATUS_FINAL
        )

        quotation.save(
            update_fields=[
                "price",
                "final_message",
                "status",
            ]
        )

                # Notify customer that provider sent a final offer.
        create_notification(
            recipient=quotation.request.customer,
            title="Provider Sent Final Offer",
            message=(
                f"The provider sent a final offer of "
                f"Rs. {quotation.price} for service request "
                f"#{quotation.request_id}."
            ),
            notification_type=Notification.QUOTATION,
            event_key=f"quotation:{quotation.id}:final:customer",
        )





        # -------------------------------------------------
        # RETURN UPDATED QUOTATION
        # -------------------------------------------------

        serializer = self.get_serializer(
            quotation
        )

        return Response(
            serializer.data,
            status=status.HTTP_200_OK
        )

    # =========================================================
# PROVIDER MESSAGES
# =========================================================

class MessageListCreateView(
    generics.ListCreateAPIView
):

    serializer_class = MessageSerializer

    permission_classes = [
        IsAuthenticated
    ]

    def get_queryset(self):

        user = self.request.user

        provider_id = self.request.query_params.get(
            "provider_id"
        )

        # -------------------------------------------------
        # PROVIDER
        # -------------------------------------------------

        if user.role == "provider":

            provider = getattr(
                user,
                "provider_profile",
                None
            )

            if not provider:
                return Message.objects.none()

            queryset = Message.objects.filter(
                provider=provider
            )

        # -------------------------------------------------
        # CUSTOMER
        # -------------------------------------------------

        elif user.role == "customer":

            queryset = Message.objects.filter(
                sender=user
            ) | Message.objects.filter(
                receiver=user
            )

            if provider_id:
                queryset = queryset.filter(
                    provider_id=provider_id
                )

        # -------------------------------------------------
        # OTHER ROLES
        # -------------------------------------------------

        else:

            return Message.objects.none()

        return queryset.select_related(
            "sender",
            "receiver",
            "provider",
            "provider__user",
        ).order_by(
            "created_at"
        )

    def perform_create(self, serializer):

        user = self.request.user

        # -------------------------------------------------
        # ONLY CUSTOMER OR PROVIDER
        # -------------------------------------------------

        if user.role not in [
            "customer",
            "provider",
        ]:

            raise serializers.ValidationError(
                "Only customers and providers can send messages."
            )

        provider_id = self.request.data.get(
            "provider"
        )

        if not provider_id:

            raise serializers.ValidationError(
                "Provider is required."
            )

        # -------------------------------------------------
        # GET PROVIDER
        # -------------------------------------------------

        from providers.models import ProviderProfile

        try:

            provider = ProviderProfile.objects.select_related(
                "user"
            ).get(
                id=provider_id
            )

        except ProviderProfile.DoesNotExist:

            raise serializers.ValidationError(
                "Provider not found."
            )

        # -------------------------------------------------
        # CUSTOMER → PROVIDER
        # -------------------------------------------------

        if user.role == "customer":

            # Customer can message only fully verified providers.
            if provider.verification_status != ProviderProfile.APPROVED:
                raise serializers.ValidationError(
                    "This provider is not verified."
                )

            from providers.models import ProviderKYC

            kyc_approved = ProviderKYC.objects.filter(
                provider=provider,
                status=ProviderKYC.APPROVED,
            ).exists()

            if not kyc_approved:
                raise serializers.ValidationError(
                    "This provider's identity verification is not approved."
                )

            receiver = provider.user

        # -------------------------------------------------
        # PROVIDER → CUSTOMER
        # -------------------------------------------------

        else:

            receiver_id = self.request.data.get(
                "receiver"
            )

            if not receiver_id:

                raise serializers.ValidationError(
                    "Receiver is required."
                )

            try:

                from users.models import User

                receiver = User.objects.get(
                    id=receiver_id,
                    role="customer",
                )

            except User.DoesNotExist:

                raise serializers.ValidationError(
                    "Customer not found."
                )

            # Provider can only send through
            # their own provider profile.

            if provider.user != user:

                raise serializers.ValidationError(
                    "You can only send messages as your own provider profile."
                )

                # -------------------------------------------------
        # MESSAGE CONTENT / ATTACHMENT
        # -------------------------------------------------

        content = self.request.data.get(
            "content",
            ""
        )

        image = self.request.FILES.get(
            "image"
        )

        file = self.request.FILES.get(
            "file"
        )

        # At least one of these must be provided.
        if (
            not str(content).strip()
            and not image
            and not file
        ):

            raise serializers.ValidationError(
                "Message cannot be empty."
            )

        # -------------------------------------------------
        # SAVE MESSAGE
        # -------------------------------------------------

        serializer.save(
            sender=user,
            receiver=receiver,
            provider=provider,
            image=image,
            file=file,
        )
