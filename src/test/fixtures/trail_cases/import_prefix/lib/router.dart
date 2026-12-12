import 'package:go_router/go_router.dart';
import 'a/pages.dart';
import 'b/pages.dart' as b;
final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/login', builder: (c, s) => const LoginPage()),
  GoRoute(path: '/cart', builder: (c, s) => const CartPage()),
  GoRoute(path: '/b', builder: (c, s) => const b.ResultPage()),
]);
