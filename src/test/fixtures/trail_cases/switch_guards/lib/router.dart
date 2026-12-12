import 'package:go_router/go_router.dart';
import 'pages.dart';
final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/a', builder: (c, s) => const APage()),
  GoRoute(path: '/b', builder: (c, s) => const APage()),
  GoRoute(path: '/c', builder: (c, s) => const APage()),
  GoRoute(path: '/d', builder: (c, s) => const APage()),
  GoRoute(path: '/e', builder: (c, s) => const APage()),
  GoRoute(path: '/f', builder: (c, s) => const APage()),
  GoRoute(path: '/g', builder: (c, s) => const APage()),
  GoRoute(path: '/h', builder: (c, s) => const APage()),
]);
