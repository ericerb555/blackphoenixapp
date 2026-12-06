/**
 * routes.tsx — All page imports and route map.
 * To add a new page: import it here and add a key to pageMap.
 * App.tsx never needs to change.
 */

import { lazy } from "react";

// Critical Pages - no lazy loading (avoids Suspense issues on first render)
import Login from "./pages/Login";
import SignUp from "./pages/SignUp";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import DataDeletion from "./pages/DataDeletion";
import DataProcessingAgreement from "./pages/DataProcessingAgreement";
import MasterServiceAgreement from "./pages/MasterServiceAgreement";
import TermsOfService from "./pages/TermsOfService";
/**
 * Not lazy, unlike RefundPolicy below, and deliberately.
 *
 * This is the page an enterprise reviewer or an acquirer's diligence opens
 * first, often as a cold link pasted from an email. A Suspense fallback on
 * that first render is a blank panel on the one page whose whole job is to
 * look like a company that has its house in order.
 */
import Security from "./pages/Security";
import DirectoryLandingPage from "./pages/DirectoryLandingPage";
import BuildsLandingPage from "./pages/BuildsLandingPage";
import HandymanLandingPage from "./pages/HandymanLandingPage";
import PropertyManagementLandingPage from "./pages/PropertyManagementLandingPage";
import ContractorNetworkLandingPage from "./pages/ContractorNetworkLandingPage";
import TerritoryLandingPage from "./pages/TerritoryLandingPage";
import MarketingHubLandingPage from "./pages/MarketingHubLandingPage";
import SubcontractorApplication from "./pages/SubcontractorApplication";
import JoinUsHub from "./pages/JoinUsHub";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";

// App Pages
const UnifiedDashboard = lazy(() => import("./pages/UnifiedDashboard"));
const PolicyLinks = lazy(() => import("./pages/PolicyLinks"));
const ArchitectReview = lazy(() => import("./pages/ArchitectReview"));
const JunkQuoteLink = lazy(() => import("./pages/JunkQuoteLink"));
const JunkPricer = lazy(() => import("./pages/JunkPricer"));
const MyEstimate = lazy(() => import("./pages/MyEstimate"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));
const AutopilotCampaigns = lazy(() => import("./pages/AutopilotCampaigns"));
const VideoStudio = lazy(() => import("./pages/VideoStudio"));
const CustomerPortalApp = lazy(() => import("./components/portals/CustomerPortalView"));
const AdminAlerts = lazy(() => import("./pages/AdminAlerts"));
const PhoenixCommandCenter = lazy(() => import("./pages/PhoenixCommandCenter"));
const PhoenixBrainPrototype = lazy(() => import("./pages/PhoenixBrainPrototype"));
const CustomersNew = lazy(() => import("./pages/CustomersNew"));
const InvoicesNew = lazy(() => import("./pages/InvoicesNew"));
const PaymentComplete = lazy(() => import("./pages/PaymentComplete"));
const ProjectsNew = lazy(() => import("./pages/ProjectsNew"));
const VendorsAdminHub = lazy(() => import("./pages/VendorsAdminHub"));
const VendorApplication = lazy(() => import("./pages/VendorApplication"));
const InvestorApplication = lazy(() => import("./pages/InvestorApplication"));
const AdvertiserApplication = lazy(() => import("./pages/AdvertiserApplication"));
const ServiceProviderApplication = lazy(() => import("./pages/ServiceProviderApplication"));
const TerritoryApplication = lazy(() => import("./pages/TerritoryApplication"));
/**
 * Built in full and never reachable.
 *
 * This is a purpose-written property-manager form — portfolio size, property
 * types, service area, current software, maintenance spend, pain points,
 * timeline, the plan builder and a terms agreement — and nothing routed to it
 * or imported it. The sign-up modal rendered its own generic copy inline
 * instead, which asked less and (because it set no `applicationType`) had the
 * applicant approved into a customer portal.
 */
const PropertyManagerApplication = lazy(() => import("./pages/PropertyManagerApplication"));
const InvestmentOpportunities = lazy(() => import("./pages/InvestmentOpportunities"));
const InvestmentManagement = lazy(() => import("./pages/InvestmentManagement"));
const PropertyPartnership = lazy(() => import("./pages/PropertyPartnership"));
const PropertyAIStudio = lazy(() => import("./pages/PropertyAIStudio"));
const VariancesStudio = lazy(() => import("./pages/VariancesStudio"));
const ProductPagePilot = lazy(() => import("./pages/ProductPagePilot"));
const CampaignPage = lazy(() => import("./pages/CampaignPage"));
const DropshipperAdmin = lazy(() => import("./components/DropshipperAdminPanel"));
const PublicStore = lazy(() => import("./pages/PublicStore"));
const OrderTracking = lazy(() => import("./components/OrderTracking"));
const PromotionsManager = lazy(() => import("./pages/PromotionsManager"));
const AIRankingEngine = lazy(() => import("./pages/AIRankingEngine"));
const AiSeoEngine = lazy(() => import("./pages/AiSeoEngine"));
const AutoProductPilot = lazy(() => import("./pages/AutoProductPilot"));
const SocialMediaHub = lazy(() => import("./pages/SocialMediaHub"));
const EmailLeadGen = lazy(() => import("./pages/EmailLeadGen"));
const LocalLeadsLanding = lazy(() => import("./pages/LocalLeadsLanding"));
const LoyaltyProgram = lazy(() => import("./pages/LoyaltyProgram"));
const ShopperAccountPortal = lazy(() => import("./pages/ShopperAccountPortal"));
const QRCodeGenerator = lazy(() => import("./pages/QRCodeGenerator"));
const RevenueAnalytics = lazy(() => import("./pages/RevenueAnalytics"));
const SMSMarketing = lazy(() => import("./pages/SMSMarketing"));
const AffiliateProgram = lazy(() => import("./pages/AffiliateProgram"));
const InvoiceBuilder = lazy(() => import("./pages/InvoiceBuilder"));
const FlashSaleManager = lazy(() => import("./pages/FlashSaleManager"));
const GiftCards = lazy(() => import("./pages/GiftCards"));
const RewardsPerksHub = lazy(() => import("./pages/RewardsPerksHub"));
const SubscribeAndSave = lazy(() => import("./pages/SubscribeAndSave"));
const ReviewsDashboard = lazy(() => import("./pages/ReviewsDashboard"));
const AbandonedCart = lazy(() => import("./pages/AbandonedCart"));
const CouponManager = lazy(() => import("./pages/CouponManager"));
const LeadCRM = lazy(() => import("./pages/LeadCRM"));
const AnalyticsDashboard = lazy(() => import("./pages/AnalyticsDashboard"));
const OrderManager = lazy(() => import("./pages/OrderManager"));
const JobTrackingHub = lazy(() => import("./pages/JobTrackingHub"));
const RevenueMonetizationHub = lazy(() => import("./pages/RevenueMonetizationHub"));
const CustomerRegistrationForm = lazy(() => import("./pages/CustomerRegistrationForm"));
const SupplierManagementHub = lazy(() => import("./pages/SupplierManagementHub"));
const CustomerQuoteApproval = lazy(() => import("./pages/CustomerQuoteApproval"));
const ChangeOrderApproval = lazy(() => import("./pages/ChangeOrderApproval"));
const UserManagementHub = lazy(() => import("./pages/UserManagementHub"));
const SubscriptionHub = lazy(() => import("./pages/SubscriptionHub"));
const CohortManagement = lazy(() => import("./pages/CohortManagement"));
const PricingAndPackages = lazy(() => import("./pages/PricingAndPackages"));
const MasterAdminDashboard = lazy(() => import("./pages/MasterAdminDashboard"));
const UnifiedProjectPipeline = lazy(() => import("./pages/UnifiedProjectPipeline"));
const WorkOrderManager = lazy(() => import("./components/WorkOrderManager"));
const RequestServicePage = lazy(() => import("./pages/RequestServicePage"));
const MaterialsCenter = lazy(() => import("./pages/MaterialsCenter"));
const PricingSettings = lazy(() => import("./pages/PricingSettings"));
const LaborRatesConfig = lazy(() => import("./components/LaborRatesConfig"));
const LaborTasksConfig = lazy(() => import("./components/LaborTasksConfig"));
const SidingTakeoff = lazy(() => import("./components/SidingTakeoff"));
const OpeningsTakeoff = lazy(() => import("./components/OpeningsTakeoff"));
const FlooringTakeoff = lazy(() => import("./components/FlooringTakeoff"));
const ServiceScheduling = lazy(() => import("./pages/ServiceScheduling"));
const UnifiedCRMHub = lazy(() => import("./pages/UnifiedCRMHub"));
const PropertyManagementHub = lazy(() => import("./pages/PropertyManagementHub"));
const PropertyManagementTest = lazy(() => import("./components/PropertyManagementTest"));
const CalendarScheduleView = lazy(() => import("./components/CalendarScheduleView"));
const ApplicationSubmissions = lazy(() => import("./pages/ApplicationSubmissions"));
const PortalOnboarding = lazy(() => import("./pages/PortalOnboarding"));
const BusinessProfilesHub = lazy(() => import("./components/BusinessProfilesHub"));
const OwnersDashboard = lazy(() => import("./pages/OwnersDashboard"));
const ProductCatalogAdmin = lazy(() => import("./pages/ProductCatalogAdmin"));
const PortalsHub = lazy(() => import("./pages/PortalsHub"));
const SubcontractorPortal = lazy(() => import("./components/portals/SubcontractorPortal"));
const VendorPortalView = lazy(() => import("./components/portals/VendorPortalView"));
const AdvertiserPortalView = lazy(() => import("./components/portals/AdvertiserPortalView"));
const InvestorPortalView = lazy(() => import("./components/portals/InvestorPortalView"));
const PropertyManagerPortalView = lazy(() => import("./components/portals/PropertyManagerPortalView"));
const CondoManagerPortalView = lazy(() => import("./components/portals/CondoManagerPortalView"));
const CondoAssociationPortalView = lazy(() => import("./components/portals/CondoAssociationPortalView"));
const LandlordPortalView = lazy(() => import("./components/portals/LandlordPortalView"));
const SubTenantPortal = lazy(() => import("./components/portals/SubTenantPortal"));
const PortalDemoSelector = lazy(() => import("./pages/PortalDemoSelector"));
const TradesWorkerMarketing = lazy(() => import("./pages/marketing/TradesWorkerMarketing"));
const VendorMarketing = lazy(() => import("./pages/marketing/VendorMarketing"));
const SubcontractorMarketing = lazy(() => import("./pages/marketing/SubcontractorMarketing"));
const CompanyDataRestoration = lazy(() => import("./pages/CompanyDataRestoration"));
const CompanyRecovery = lazy(() => import("./pages/CompanyRecovery"));
const CompanySetup = lazy(() => import("./pages/CompanySetup"));
const NotificationSettings = lazy(() => import("./pages/NotificationSettings"));
const SmsOptOut = lazy(() => import("./pages/SmsOptOut"));
const UnifiedPaymentCenter = lazy(() => import("./pages/UnifiedPaymentCenter"));
const CompanyPaymentRouting = lazy(() => import("./pages/CompanyPaymentRouting"));
const StripeCheckout = lazy(() => import("./pages/StripeCheckout"));
const JobFinancialTracker = lazy(() => import("./pages/JobFinancialTracker"));
const FinancialReconciliation = lazy(() => import("./pages/FinancialReconciliation"));
const EnterpriseReporting = lazy(() => import("./pages/EnterpriseReporting"));
const ChangeOrderCameraApp = lazy(() => import("./pages/ChangeOrderCameraApp"));
const WasteDisposalTracking = lazy(() => import("./pages/WasteDisposalTracking"));
const WeatherJobSiteMonitor = lazy(() => import("./pages/WeatherJobSiteMonitor"));
const CodeTracker = lazy(() => import("./pages/CodeTracker"));
const PurchaseOrders = lazy(() => import("./pages/PurchaseOrders"));
const JobsCenter = lazy(() => import("./pages/JobsCenter"));
const DiscountGrants = lazy(() => import("./pages/DiscountGrants"));
const EnterpriseEmailManagement = lazy(() => import("./pages/EnterpriseEmailManagement"));
const SocialMediaManager = lazy(() => import("./pages/SocialMediaManager"));
const ModuleManager = lazy(() => import("./pages/ModuleManager"));
const ReferralRewards = lazy(() => import("./pages/ReferralRewards"));
const AIDiagnostics = lazy(() => import("./pages/AIDiagnostics"));
const DiagnosticLogos = lazy(() => import("./pages/DiagnosticLogos"));
const DiagnosticLogosDebug = lazy(() => import("./pages/DiagnosticLogosDebug"));
const UploadMyLogo = lazy(() => import("./pages/UploadMyLogo"));
const CheckMyCompanies = lazy(() => import("./pages/CheckMyCompanies"));
const FixMyLogo = lazy(() => import("./pages/FixMyLogo"));
const SpocketIntegration = lazy(() => import("./pages/SpocketIntegration"));
const PropertyRevenueHub = lazy(() => import("./pages/PropertyRevenueHub"));
const PropertyAIEnterprise = lazy(() => import("./pages/PropertyAIEnterprise"));
const OrderSuccess = lazy(() => import("./pages/OrderSuccess"));
const DigitalStorefront = lazy(() => import("./pages/DigitalStorefront"));
const DigitalProductPage = lazy(() => import("./pages/DigitalProductPage"));
const MarketplaceAdmin = lazy(() => import("./pages/MarketplaceAdmin"));
const AdCreator = lazy(() => import("./pages/AdCreator"));
const DocumentViewer = lazy(() => import("./pages/DocumentViewer"));
const PermitAI = lazy(() => import("./pages/PermitAI"));
const SubcontractorEnterprise = lazy(() => import("./pages/SubcontractorEnterprise"));
const BidRoom = lazy(() => import("./pages/BidRoom"));
const ExchangeListing = lazy(() => import("./pages/ExchangeListing"));
const ExchangeDirectory = lazy(() => import("./pages/ExchangeDirectory"));
const ExchangeCategory = lazy(() => import("./pages/ExchangeCategory"));
const ExchangeClaim = lazy(() => import("./pages/ExchangeClaim"));
const ExchangeServicesClaim = lazy(() => import("./pages/ExchangeServicesClaim"));
const ExchangeAccount = lazy(() => import("./pages/ExchangeAccount"));
const ExchangePlaces = lazy(() => import("./pages/ExchangePlaces"));
const ExchangeTowns = lazy(() => import("./pages/ExchangeTowns"));
const ExchangeBusinessDeals = lazy(() => import("./pages/ExchangeBusinessDeals"));
const ExchangeDealReview = lazy(() => import("./pages/ExchangeDealReview"));
const ExchangeLogoReview = lazy(() => import("./pages/ExchangeLogoReview"));
const SlowQueries = lazy(() => import("./pages/SlowQueries"));
const ExchangeClaimReview = lazy(() => import("./pages/ExchangeClaimReview"));
const ReturnPortal = lazy(() => import("./pages/ReturnPortal"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const DeckDesigner = lazy(() => import("./pages/DeckDesigner"));
const StairCalculator = lazy(() => import("./pages/StairCalculator"));
const TownDocumentScanner = lazy(() => import("./pages/TownDocumentScanner"));
const TownPermitTracker = lazy(() => import("./pages/TownPermitTracker"));
const Services = lazy(() => import("./pages/Services"));
const PortalDemoHub = lazy(() => import("./pages/PortalDemoHub"));
const PortalGlobalSettings = lazy(() => import("./pages/PortalGlobalSettings"));
const MasterScheduling = lazy(() => import("./pages/MasterScheduling"));
const WorkBoard = lazy(() => import("./pages/WorkBoard"));
const EnterpriseContentCenter = lazy(() => import("./pages/EnterpriseContentCenter"));
const PortalCreation = lazy(() => import("./pages/PortalCreation"));
const PortalManagement = lazy(() => import("./pages/PortalManagement"));
const PortalAccess = lazy(() => import("./pages/PortalAccess"));
const EmployeeMobileApp = lazy(() => import("./pages/EmployeeMobileApp"));
const MobileHub = lazy(() => import("./pages/MobileHub"));
const EmployeePortalView = lazy(() => import("./components/portals/EmployeePortalView"));
const OnCallEmergencyPortal = lazy(() => import("./components/portals/OnCallEmergencyPortal"));
const PricingPage = lazy(() => import("./pages/PricingPage"));
const CustomerDocs = lazy(() => import("./pages/CustomerDocs"));
const InvestmentCalculator = lazy(() => import("./pages/InvestmentCalculator"));
const AdminPortalView = lazy(() => import("./components/portals/AdminPortalView"));
const TerritoryPortalView = lazy(() => import("./components/portals/TerritoryPortalView"));
const WorkOrderCompletionReports = lazy(() => import("./pages/WorkOrderCompletionReports"));
const QuotingAccuracy = lazy(() => import("./pages/QuotingAccuracy"));
const Messaging = lazy(() => import("./pages/Messaging"));
const LiveChatManager = lazy(() => import("./pages/LiveChatManager"));
const PhotoImporter = lazy(() => import("./pages/PhotoImporter"));
const JobPhotos = lazy(() => import("./pages/JobPhotos"));
const OurWork = lazy(() => import("./pages/OurWork"));
const Blog = lazy(() => import("./pages/Blog"));
const MarketingAutomation = lazy(() => import("./pages/MarketingAutomation"));
const RetargetingPixelSetup = lazy(() => import("./pages/RetargetingPixelSetup"));
const BlogManager = lazy(() => import("./pages/BlogManager"));
const ReviewSurveyManager = lazy(() => import("./pages/ReviewSurveyManager"));
const InfluencerTracker = lazy(() => import("./pages/InfluencerTracker"));
// Routed again. It was unrouted because GET /keywords did not exist on the
// server — the route was sitting in an unmounted router — so the page could
// only ever fall back to its sample data. That router is mounted now and the
// route answers, which was the whole reason for the detour.
const KeywordTracker = lazy(() => import("./pages/KeywordTracker"));
const CustomerPortal = lazy(() => import("./pages/CustomerPortal"));
const SubscriptionMaintenancePlans = lazy(() => import("./pages/SubscriptionMaintenancePlans"));
const MaintenancePlanAdmin = lazy(() => import("./pages/MaintenancePlanAdmin"));
const HREmployeeHub = lazy(() => import("./pages/HREmployeeHub"));
const BlueprintAnalysisPage = lazy(() => import("./pages/BlueprintAnalysisPage"));
const ExitIntentManager = lazy(() => import("./pages/ExitIntentManager"));
const EmergencyServicesLandingPage = lazy(() => import("./pages/EmergencyServicesLandingPage"));
const DIYRepairEncyclopedia = lazy(() => import("./pages/documents/DIYRepairEncyclopedia"));
const TenantApplication = lazy(() => import("./pages/TenantApplication"));
const ScreeningFee = lazy(() => import("./pages/ScreeningFee"));
const ScreeningSettings = lazy(() => import("./pages/ScreeningSettings"));

// ── Re-exports for auth pages (used directly in App.tsx renderPage) ──────────
export { Login, SignUp, ForgotPassword, ResetPassword, DirectoryLandingPage };

// ── Route Map ─────────────────────────────────────────────────────────────────
// Key = URL path segment, Value = page component
export const pageMap: Record<string, React.ComponentType<any> | React.LazyExoticComponent<React.ComponentType<any>>> = {
  // Landing Pages
  "landing":                       DirectoryLandingPage,
  "landing-page":                  DirectoryLandingPage,
  "directory":                     DirectoryLandingPage,
  "directory-landing-page":        DirectoryLandingPage,

  // Section Landing Pages
  "builds-landing-page":                    BuildsLandingPage,
  "handyman-landing-page":                  HandymanLandingPage,
  "demo-landing-page":                      DirectoryLandingPage,
  "property-management-landing-page":       PropertyManagementLandingPage,
  "territory-landing-page":                 TerritoryLandingPage,
  "emergency-services-landing-page":        EmergencyServicesLandingPage,
  "self-service":                           DIYRepairEncyclopedia,
  "marketing-hub-landing-page":             MarketingHubLandingPage,
  "contractor-network-landing-page":        ContractorNetworkLandingPage,

  // Auth (handled inline in renderPage, listed here as fallback)
  "sign-up":  SignUp,
  "signup":   SignUp,
  "join-us":        JoinUsHub,
  "join":           JoinUsHub,
  "create-account": JoinUsHub,
  "get-started":    JoinUsHub,

  // Dashboards
  "dashboard":                  UnifiedDashboard,
  "unified-dashboard":          UnifiedDashboard,
  "master-admin-dashboard":     MasterAdminDashboard,
  /**
   * An administrator's dashboard is the employee portal.
   *
   * Both of these rendered `OwnersDashboard` — the owner's control centre,
   * which has no role check in it — so "the admin dashboard" and "the owner
   * dashboard" were the same twenty-one tabs under four names. An admin is an
   * employee with an admin badge: their home is their own work, with the admin
   * alerts and a button to each section they may open mounted onto it.
   *
   * `admin-advanced-dashboard` keeps pointing at the owner's screen and is
   * listed in `OWNER_ONLY_ROUTES`, so it is now actually owner-only rather
   * than owner-only in name.
   */
  "admin-dashboard":            EmployeePortalView,
  "admin-advanced-dashboard":   OwnersDashboard,
  "owners-dashboard":           OwnersDashboard,
  "product-catalog":            ProductCatalogAdmin,
  "catalog-pricing":            ProductCatalogAdmin,
  "company-data-restoration":   CompanyDataRestoration,
  "company-recovery":           CompanyRecovery,
  "company-setup":              CompanySetup,
  "settings":                   OwnersDashboard,
  "admin-alerts":               AdminAlerts,
  // Phoenix. Two spellings because the thing has two names in conversation.
  "phoenix":                    PhoenixCommandCenter,
  "phoenix-ai":                 PhoenixCommandCenter,
  // Prototype. Lazy, so three.js only loads for whoever opens it.
  "phoenix-prototype":          PhoenixBrainPrototype,
  "notification-settings":      NotificationSettings,
  /**
   * Public by necessity. Somebody who wants the texts to stop has no account
   * and is not going to make one, and an opt-out behind a sign-in is the same
   * as no opt-out at all — which is the thing a carrier checks for.
   */
  "sms-opt-out":                SmsOptOut,
  "stop":                       SmsOptOut,

  // Core Business
  "customers":    CustomersNew,
  "invoices":     InvoicesNew,
  "invoices-new": InvoicesNew,
  "payment-complete": PaymentComplete,
  "projects":     ProjectsNew,
  "projects-new": ProjectsNew,
  "payroll":      HREmployeeHub,

  // Hub Pages
  "job-tracking-hub":           JobTrackingHub,
  "revenue-monetization-hub":   RevenueMonetizationHub,
  "customer-management-hub":    UnifiedCRMHub,
  "customer-registration":      CustomerRegistrationForm,
  "apply":                      TenantApplication,
  "screening-fee":              ScreeningFee,
  "screening-settings":         ScreeningSettings,
  "materials-estimating-hub":   MaterialsCenter,
  "supplier-management-hub":    SupplierManagementHub,
  "hr-employee-hub":            HREmployeeHub,
  "customer-quote-approval":    CustomerQuoteApproval,
  // Opened from an email by a customer with no account, so it takes the same
  // ?token= form the quote approval page already uses.
  "change-order-approval":      ChangeOrderApproval,

  // Vendors & eCommerce
  "vendors-admin-hub":          VendorsAdminHub,
  "vendor-advertising-hub":     VendorsAdminHub,
  "vendor-management":          VendorsAdminHub,
  "vendor-api-management":      VendorsAdminHub,
  "vendor-application":         VendorApplication,
  "subcontractor-application":  SubcontractorApplication,
  "investor-application":       InvestorApplication,
  "advertiser-application":     AdvertiserApplication,
  "service-provider-application": ServiceProviderApplication,
  "territory-application":      TerritoryApplication,
  "property-manager-application": PropertyManagerApplication,
  "dropshipper-admin":          DropshipperAdmin,
  "public-store":               PublicStore,
  /*
   * One product, by id, and it is the SAME page as the shop.
   *
   * The value of this route is what a crawler reads before React runs —
   * `api/render` fills in the title, the price and the Product schema.
   * A person who follows the link wants to buy, and the shop is where
   * buying happens, so it opens there with the item in view rather than on
   * a detail page that would then have to reimplement the cart.
   */
  "shop-item":                  PublicStore,
  "order-tracking":             OrderTracking,
  "promotions-manager":         PromotionsManager,
  "exit-intent":                ExitIntentManager,
  "exit-intent-manager":        ExitIntentManager,
  "live-chat":                  LiveChatManager,
  "live-chat-manager":          LiveChatManager,

  // Marketing Tools
  "photo-importer":       PhotoImporter,
  "job-photos":           JobPhotos,
  "work":                 OurWork,
  "blog":                 Blog,
  "gallery":              OurWork,
  "photos":               JobPhotos,
  "marketing-automation": MarketingAutomation,
  "retargeting-pixels":   RetargetingPixelSetup,
  "blog-manager":         BlogManager,
  "review-surveys":       ReviewSurveyManager,
  "influencer-tracker":   InfluencerTracker,
  "keyword-tracker":      KeywordTracker,
  "customer-portal":      CustomerPortal,
  "ai-ranking-engine":    AIRankingEngine,
  "ai-seo-engine":        AiSeoEngine,
  "auto-product-pilot":   AutoProductPilot,
  "social-media-hub":     SocialMediaHub,
  "autopilot-campaigns":  AutopilotCampaigns,
  "video-studio":  VideoStudio,
  "email-lead-gen":       EmailLeadGen,

  // Geo-targeted landing
  "local":  LocalLeadsLanding,
  "offer":  LocalLeadsLanding,
  "nearby": LocalLeadsLanding,

  // Loyalty & Rewards
  "loyalty":  LoyaltyProgram,
  "rewards":  LoyaltyProgram,

  // Shopper account portal (orders, returns, points)
  "my-account": ShopperAccountPortal,
  "account":    ShopperAccountPortal,
  "my-orders":  ShopperAccountPortal,

  // QR Code
  "qr-codes":     QRCodeGenerator,
  "qr-generator": QRCodeGenerator,

  // Revenue Analytics
  "revenue-analytics": RevenueAnalytics,
  "analytics":         AnalyticsDashboard,

  // SMS Marketing
  "sms-marketing":  SMSMarketing,
  "text-marketing": SMSMarketing,

  // Subscribe & Save
  "subscribe":         SubscribeAndSave,
  "subscribe-and-save": SubscribeAndSave,
  "subscriptions":     SubscribeAndSave,

  // Gift Cards
  "gift-cards": GiftCards,
  "gift-card":  GiftCards,
  "gifts":      GiftCards,

  // Rewards & Perks Hub — loyalty, affiliate, referrals, gift cards, gift hours
  "rewards-perks":     RewardsPerksHub,
  "rewards-hub":       RewardsPerksHub,
  "perks":             RewardsPerksHub,

  // Reviews
  "reviews":         ReviewsDashboard,
  "product-reviews": ReviewsDashboard,

  // Abandoned Cart
  "abandoned-carts": AbandonedCart,
  "abandoned-cart":  AbandonedCart,
  "cart-recovery":   AbandonedCart,

  // Coupons
  "coupons":       CouponManager,
  "coupon-manager": CouponManager,
  "promo-codes":   CouponManager,

  // Lead CRM
  "crm":      UnifiedCRMHub,
  "leads":    LeadCRM,
  "lead-crm": LeadCRM,

  // Analytics
  "business-analytics": AnalyticsDashboard,
  "insights":           AnalyticsDashboard,

  // Orders
  "orders":        OrderManager,
  "order-manager": OrderManager,
  "order-history": OrderManager,

  // Flash Sales
  "flash-sales": FlashSaleManager,
  "flash-sale":  FlashSaleManager,
  "promotions":  FlashSaleManager,

  // Invoice Builder
  "invoice":    InvoiceBuilder,
  "estimates":  InvoiceBuilder,

  // Service Booking — single system (all aliases resolve to ServiceScheduling)
  "book":     ServiceScheduling,
  "booking":  ServiceScheduling,
  "services": ServiceScheduling,
  "quote":    ServiceScheduling,

  // Affiliate
  "affiliate": AffiliateProgram,
  "referral":  AffiliateProgram,
  "refer":     AffiliateProgram,

  // Customer Portal (app view)
  "customer-app":                  CustomerPortalApp,
  "customer-portal-app":           CustomerPortalApp,
  "customer-subscription-portal":  CustomerPortalApp,

  // App aliases used in nav (Vendors & eCommerce section)
  "investor-app":                  InvestorPortalView,
  "advertiser-app":                AdvertiserPortalView,
  "time-tracking":                 HREmployeeHub,

  // System Management
  "user-management-hub":     UserManagementHub,
  "user-management":         UserManagementHub,
  "user-management-admin":   UserManagementHub,
  "role-management":         UserManagementHub,
  "subscription-hub":        SubscriptionHub,
  "cohort-management":       CohortManagement,
  "pricing-and-packages":    PricingAndPackages,
  "pricing":                 PricingPage,
  "plans":                   PricingPage,
  "investment-opportunities": InvestmentOpportunities,
  "investment-management":   InvestmentManagement,
  "investment-calculator":   InvestmentCalculator,
  "property-partnership":    PropertyPartnership,
  "partner-with-us":         PropertyPartnership,
  "property-ai-studio":      PropertyAIStudio,
  "property-intelligence":   PropertyAIStudio,
  "variances":               VariancesStudio,
  "variance-filing":         VariancesStudio,
  "product-page-pilot":      ProductPagePilot,
  "page-pilot":              ProductPagePilot,
  "campaign-pages":          ProductPagePilot,
  "campaign":                CampaignPage,

  // Unified Project Pipeline (all workflow aliases → single page)
  "work-order-management":      WorkOrderManager,
  "unified-project-pipeline":   UnifiedProjectPipeline,
  "enterprise-quote-workflow":  UnifiedProjectPipeline,
  "quote-to-contract-workflow": UnifiedProjectPipeline,
  "work-request-tracking":      UnifiedProjectPipeline,
  "quote-response-hub":         UnifiedProjectPipeline,
  "work-request-hub":           UnifiedProjectPipeline,
  "work-request-intake":        UnifiedProjectPipeline,
  "work-request-form-editor":   UnifiedProjectPipeline,
  "quote-prep":                 UnifiedProjectPipeline,
  "project-pipeline":           UnifiedProjectPipeline,
  "workflow":                   UnifiedProjectPipeline,
  "pipeline":                   UnifiedProjectPipeline,

  // Request Service
  "request-service": RequestServicePage,
  "get-quote":        RequestServicePage,

  // Materials Center
  "materials-center":          MaterialsCenter,
  "materials-hub":             MaterialsCenter,
  "materials-database":        MaterialsCenter,
  "materials-procurement-hub": MaterialsCenter,
  "material-estimating":       MaterialsCenter,

  // Field / Job Tools
  "pricing-settings":    PricingSettings,
  "labor-rates-config":  LaborRatesConfig,
  "labor-hours-config":  LaborTasksConfig,
  "siding-takeoff":      SidingTakeoff,
  "openings-takeoff":    OpeningsTakeoff,
  "flooring-takeoff":    FlooringTakeoff,
  // "bid-room" is defined once, further down, as Phoenix Exchange. A second
  // entry used to sit here pointing at BidRoomV2 — and because a later key in
  // an object literal wins, it never rendered. That page has been removed.
  "service-scheduling":  ServiceScheduling,
  "unified-calendar":    CalendarScheduleView,
  "application-submissions": ApplicationSubmissions,
  "portal-onboarding": PortalOnboarding,
  "onboarding": PortalOnboarding,

  // Financial & Payroll
  "unified-payment-center":     UnifiedPaymentCenter,
  "payment-center":             UnifiedPaymentCenter,
  "company-payment-routing":    CompanyPaymentRouting,
  "stripe-connect":             CompanyPaymentRouting,
  "bank-accounts":              CompanyPaymentRouting,
  "stripe-checkout":            StripeCheckout,
  "checkout":                   StripeCheckout,
  "financial-reconciliation":   FinancialReconciliation,
  "job-financial-tracker":      JobFinancialTracker,
  "work-order-completion-reports": WorkOrderCompletionReports,
  "completion-reports":         WorkOrderCompletionReports,
  "quoting-accuracy":           QuotingAccuracy,
  "rate-learning":              QuotingAccuracy,
  "customer-docs":              CustomerDocs,
  "customer-documents":         CustomerDocs,
  "reports":                    EnterpriseReporting,

  // Project & Work Management
  "change-order-camera":    ChangeOrderCameraApp,
  "waste-disposal-tracking": WasteDisposalTracking,
  "weather-job-site-monitor": WeatherJobSiteMonitor,
  "code-tracker":            CodeTracker,
  "enterprise-coding-tracking": CodeTracker,
  "master-scheduling":       MasterScheduling,
  // Every job and everybody, one day at a time. See the file header: the
  // master schedule shows bookings, so a job nobody is on appears nowhere.
  "work-board":              WorkBoard,
  "scheduling-board":        WorkBoard,
  "master-schedule":         MasterScheduling,

  // Operations & Tools
  "purchase-orders":      PurchaseOrders,
  "jobs":                 JobsCenter,
  "job-center":           JobsCenter,
  "discount-grants":      DiscountGrants,
  "discounts":            DiscountGrants,

  // Communication
  "messaging":        Messaging,
  "messages":         Messaging,
  "enterprise-email": EnterpriseEmailManagement,

  // Company & System
  "enterprise-invoicing":  InvoicesNew,
  "company-profile":       BusinessProfilesHub,
  "diagnostic-logos":      DiagnosticLogos,
  "diagnostic-logos-debug": DiagnosticLogosDebug,
  "upload-my-logo":        UploadMyLogo,
  "check-my-companies":    CheckMyCompanies,
  "fix-my-logo":           FixMyLogo,
  "spocket":               SpocketIntegration,
  "spocket-integration":   SpocketIntegration,
  "property-revenue":      PropertyRevenueHub,
  "property-revenue-intel": PropertyRevenueHub,
  "revenue-intel":         PropertyRevenueHub,
  "property-ai-enterprise": PropertyAIEnterprise,
  "property-ai":           PropertyAIEnterprise,
  "pai":                   PropertyAIEnterprise,
  "order-success":         OrderSuccess,
  "store":                 DigitalStorefront,
  "digital-store":         DigitalStorefront,
  "shop":                  DigitalStorefront,
  "digital-products":      DigitalStorefront,
  // Single-product page, deep-linked as /digital-product?id=<productId>.
  "digital-product":       DigitalProductPage,
  "product":               DigitalProductPage,
  "marketplace-admin":     MarketplaceAdmin,
  "digital-products-admin": MarketplaceAdmin,
  "ad-creator":            AdCreator,
  "ads":                   AdCreator,
  "promotions-creator":    AdCreator,
  "document":              DocumentViewer,
  "doc":                   DocumentViewer,
  "permit-ai":             PermitAI,
  "permits":               PermitAI,
  "building-codes":        PermitAI,

  // Design & Content
  "social-media":             SocialMediaManager,
  "social-media-manager":     SocialMediaManager,
  "module-manager":           ModuleManager,
  "module-access-control":    ModuleManager,
  "referral-rewards":         ReferralRewards,
  "employee-management":      UserManagementHub,
  "ai-diagnostics":           AIDiagnostics,
  "unified-crm":              UnifiedCRMHub,
  "customer-management":      UnifiedCRMHub,
  "property-management-hub":  PropertyManagementHub,
  "property-management-test": PropertyManagementTest,
  "enterprise-hr":            HREmployeeHub,
  "subcontractor-enterprise": SubcontractorEnterprise,
  "bid-room":                BidRoom,

  // Public: a resident looking up a local business has no account by design,

  // and these pages are what a search engine indexes. A new domain has no

  // search authority, and this is how it is earned.

  "exchange-listing":        ExchangeListing,
  /**
   * The browse surface. Public for the same reason the listing page is: a
   * resident looking up a plumber has no account, and these are the pages a
   * search engine indexes on a domain with no authority to start with.
   *
   * `exchange` is the front door and `exchange-category` is what links a
   * resident to a listing — without them a listing was reachable only by
   * typing its slug.
   */
  "exchange":                ExchangeDirectory,
  "exchange-category":       ExchangeCategory,
  /**
   * The map as a destination: every business in a town, nearest first, no
   * category needed. Public for the same reason as the rest of the browse
   * surface — a resident looking for a shop has no account.
   *
   * It does NOT replace `exchange`. That page is the crawlable tree of
   * categories and names the free-traffic plan rests on; a map is a canvas
   * with nothing in it for a crawler to read. This sits beside it.
   */
  "exchange-places":         ExchangePlaces,
  /**
   * Claiming a listing. Public in the route sense — a business owner arrives
   * from their own listing page, often without an account yet — and the screen
   * itself asks them to sign in, because a claim has to belong to somebody.
   * Every claim route refuses an unidentified caller server-side.
   */
  "exchange-claim":          ExchangeClaim,
  "exchange-services":       ExchangeServicesClaim,
  "first-refusal":           ExchangeServicesClaim,
  /**
   * A resident's own account: what they saved and who they contacted.
   *
   * NOT in App's public route list, and it must not be. Browsing the Exchange
   * never needs an account — that is the positioning — but this page is
   * somebody's own record, and every route behind it refuses an unidentified
   * caller. The screen asks them to sign in rather than rendering empty.
   */
  "exchange-account":        ExchangeAccount,
  /**
   * A business publishing a deal. Reachable without a session for the same
   * reason as the claim screen: the page explains what is involved and asks
   * them to sign in. The server decides what they may actually do, and it
   * refuses anybody who does not hold a granted claim on the listing.
   */
  "exchange-business-deals": ExchangeBusinessDeals,
  /**
   * Staff only, and deliberately NOT in App's public route list.
   *
   * This queue decides what residents see. Every route behind it refuses a
   * non-staff caller server-side; the screen shows a "company access is
   * required" panel rather than an empty page, so a colleague who opens it by
   * accident learns why instead of filing a bug.
   */
  "exchange-deal-review":    ExchangeDealReview,
  /**
   * The logo queue, staff only for the same reason and on the same terms.
   *
   * A logo is the one piece of branding a listing may carry, so this is the
   * screen that decides what appears on somebody else's business. It is a look
   * at an image, never a trademark check: the claim behind each listing already
   * proved control of its phone or email.
   */
  "exchange-logo-review":    ExchangeLogoReview,
  /**
   * The slow query log. Staff only and NOT in App's public route list: the
   * query text in it names tables and columns across the whole system, which
   * is a map of the schema.
   */
  "slow-queries":            SlowQueries,
  /**
   * Where the Exchange operates, and opening somewhere new.
   *
   * Staff only, and deliberately NOT in App's public route list. Opening a
   * town compiles hundreds of real businesses; every route behind this screen
   * refuses a non-staff caller server-side.
   */
  "exchange-towns":          ExchangeTowns,
  /**
   * Staff only, and deliberately NOT in App's public route list.
   *
   * This queue decides who controls a business's public listing. The server
   * refuses every one of its routes to a non-staff caller, and the screen
   * shows a "company access is required" panel rather than an empty page, so
   * a colleague who opens it by accident learns why instead of filing a bug.
   */
  "exchange-claim-review":   ExchangeClaimReview,
  // Public: an architect reviewing a framing submittal has no account here by
  // design. The token in the path is the only thing that opens it, and it is
  // checked on the server against a stored hash.
  "architect-review":        ArchitectReview,
  "junk-quote":              JunkQuoteLink,
  // Public, and deliberately so: the server has allowed anonymous
  // estimates since `anonPricer.ts` was written ("anyone can try the
  // pricer"), and until this route there was no way in without an
  // account. See the header of JunkPricer.tsx.
  "junk-pricer":             JunkPricer,
  // Public: the customer portal for a junk estimate, opened by a token in
  // the path. Possession of the link is the authorisation — see
  // estimatePortal.ts for why it is not a login.
  "my-estimate":             MyEstimate,
  "verify-email":            VerifyEmail,
  // Public: shoppers check out as guests, so the portal must be reachable
  // without a login. The order number alone proves nothing — the server also
  // requires the email on the order to match.
  "returns":                 ReturnPortal,
  "start-a-return":          ReturnPortal,
  "deck-designer":           DeckDesigner,
  "design-center":           DeckDesigner,
  "stair-calculator":        StairCalculator,
  "stairs":                  StairCalculator,
  "document-scanner":        TownDocumentScanner,
  "scan-document":           TownDocumentScanner,
  "permit-tracker":          TownPermitTracker,
  "town-permits":            TownPermitTracker,
  "enterprise-reporting":     EnterpriseReporting,

  // Portals
  "portal-demo-hub":          PortalDemoHub,
  "mobile-hub":               MobileHub,
  "employee-portal":          EmployeePortalView,
  "on-call-portal":           OnCallEmergencyPortal,
  "vendor-portal":            VendorPortalView,
  "advertiser-portal":        AdvertiserPortalView,
  "subcontractor-portal":     SubcontractorPortal,
  "investor-portal":          InvestorPortalView,
  "admin-portal":             AdminPortalView,
  "enterprise-content-center": EnterpriseContentCenter,
  "content-center":            EnterpriseContentCenter,
  "ad-studio":                 EnterpriseContentCenter,
  "marketing-command":         EnterpriseContentCenter,
  "territory-portal":         TerritoryPortalView,
  "territory-admin-portal":   PortalsHub,
  "property-manager-portal":  PropertyManagerPortalView,
  "condo-manager-portal":     CondoManagerPortalView,
  "landlord-portal":          LandlordPortalView,
  "tenant-portal":            SubTenantPortal,
  "sub-tenant-portal":        SubTenantPortal,
  "portal-demo-selector":     PortalDemoSelector,
  "marketing-trades-worker":  TradesWorkerMarketing,
  "marketing-vendor":         VendorMarketing,
  "marketing-subcontractor":  SubcontractorMarketing,
  "employee-mobile-app":      EmployeeMobileApp,
  "owners-portal-v2":         PortalDemoHub,
  "portal-access":            PortalsHub,
  "portals-hub":              PortalsHub,
  "portal-global-settings":   PortalGlobalSettings,
  "portal-creation":          PortalCreation,
  "portal-management":        PortalManagement,

  // AI Tools
  "blueprint-analyzer":   BlueprintAnalysisPage,
  "blueprint-analysis":   BlueprintAnalysisPage,
  "ai-blueprint":         BlueprintAnalysisPage,

  // Maintenance Plans
  "maintenance-plans":              SubscriptionMaintenancePlans,
  "subscription-maintenance":       SubscriptionMaintenancePlans,
  "maintenance-subscriptions":      SubscriptionMaintenancePlans,
  "maintenance-admin":              MaintenancePlanAdmin,
  "maintenance-plan-admin":         MaintenancePlanAdmin,

  // Every policy URL in one place, for sending to an insurer or a
  // procurement questionnaire. Reached from the Systems card.
  "policy-links":      PolicyLinks,
  "policies":          PolicyLinks,

  // Legal
  "privacy":           PrivacyPolicy,
  "privacy-policy":    PrivacyPolicy,
  // Required by Meta before an app leaves development mode, and by Google Play
  // and the App Store. Several spellings because it is pasted off whichever
  // review form is asking, and each of them names it differently.
  "data-deletion":              DataDeletion,
  "data-deletion-instructions": DataDeletion,
  "delete-my-data":             DataDeletion,
  // The URL submitted to Stripe as the refund-policy disclosure. Several
  // spellings, because it gets typed by hand off a receipt.
  "refund-policy":     RefundPolicy,
  "refunds":           RefundPolicy,
  "return-policy":     RefundPolicy,
  // Drafts, not in force. Each page carries a banner saying so at the top.
  "dpa":                       DataProcessingAgreement,
  "data-processing-agreement": DataProcessingAgreement,
  "msa":                       MasterServiceAgreement,
  "master-service-agreement":  MasterServiceAgreement,
  "terms":             TermsOfService,
  "terms-of-service":  TermsOfService,
  // Several spellings because this one gets typed by hand off a questionnaire
  // or a diligence checklist, and "/trust" is what most reviewers try first.
  "security":          Security,
  "security-policy":   Security,
  "trust":             Security,

  // The condo association portal is a real destination now, not a preview.
  // It pointed at the demo hub, which is why nobody invited to an association
  // could reach it — the master condo account issues these portals, so they
  // have to lead somewhere.
  "condo-association-portal": CondoAssociationPortalView,

  // Legacy redirects (kept for backward compat)
  "vendor-portal-new":        VendorPortalView,
  "stakeholder-hub":          UnifiedDashboard,
  "mobile-app-hub":           PortalsHub,
};
