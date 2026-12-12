part of 'app.dart';

GoRouter buildRouter() => GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  // Two classes are called PurchasePage; app.dart imports the one in pages/zeta.
  GoRoute(path: '/purchase', builder: (c, s) => const PurchasePage()),
  // Two classes are called SettingsPage; the barrel app.dart imports exports the one in pages/settings.
  GoRoute(path: '/settings', builder: (c, s) => const SettingsPage()),
  // Two classes are called ReportPage and app.dart imports neither: the scan cannot tell which one this is.
  GoRoute(path: '/report', builder: (c, s) => const ReportPage()),
  GoRoute(path: '/done', builder: (c, s) => const DonePage()),
  GoRoute(path: '/old', builder: (c, s) => const OldPage()),
]);
