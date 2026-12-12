import 'package:go_router/go_router.dart';
import 'pages.dart';
final router = GoRouter(routes: [
  GoRoute(path: '/menu', builder: (c, s) => const MenuPage()),
  GoRoute(path: '/a', builder: (c, s) => const APage()),
  GoRoute(path: '/b', builder: (c, s) => const BPage()),
  GoRoute(path: '/c', builder: (c, s) => const CPage()),
  GoRoute(path: '/d', builder: (c, s) => const DPage()),
  GoRoute(path: '/e', builder: (c, s) => const EPage()),
  GoRoute(path: '/f', builder: (c, s) => const EPage()),
]);
