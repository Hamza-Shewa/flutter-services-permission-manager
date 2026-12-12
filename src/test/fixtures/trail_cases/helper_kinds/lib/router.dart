import 'package:go_router/go_router.dart';
import 'pages.dart';
enum AppRoute { home, login, cart, account_settings }
extension AppRouteX on AppRoute {
  String get toPath => '/${name.replaceAll('_', '-')}';
}
final router = GoRouter(routes: [
  GoRoute(path: AppRoute.home.toPath, builder: (c, s) => const HomePage()),
  GoRoute(path: AppRoute.login.toPath, builder: (c, s) => const LoginPage()),
  GoRoute(path: '/cart', builder: (c, s) => const CartPage()),
  GoRoute(path: '/account-settings', builder: (c, s) => const SettingsPage()),
]);
