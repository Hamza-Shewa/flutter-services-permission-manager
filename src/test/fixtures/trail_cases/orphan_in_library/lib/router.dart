import 'package:go_router/go_router.dart';
import 'pages/orders.dart';
import 'pages/account.dart';
import 'pages/qr.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/orders', builder: (c, s) => const OrdersPage()),
  GoRoute(path: '/orders/:id', builder: (c, s) => OrderDetailsPage(id: s.pathParameters['id']!)),
  GoRoute(path: '/support', builder: (c, s) => const SupportPage()),
  GoRoute(path: '/account', builder: (c, s) => const AccountPage()),
  GoRoute(path: '/qr', builder: (c, s) => const QrPage()),
]);
