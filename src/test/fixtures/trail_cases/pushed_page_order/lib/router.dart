import 'package:go_router/go_router.dart';
import 'home.dart';
final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/x', builder: (c, s) => const XPage()),
  GoRoute(path: '/y', builder: (c, s) => const XPage()),
]);
