import 'package:go_router/go_router.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/login', builder: (c, s) => const LoginPage()),
  GoRoute(path: '/profile', builder: (c, s) => const ProfilePage()),
  GoRoute(path: '/settings', builder: (c, s) => const SettingsPage()),
  GoRoute(path: '/orders', builder: (c, s) => const OrdersPage()),
  GoRoute(path: '/cart', builder: (c, s) => const CartPage()),
]);
