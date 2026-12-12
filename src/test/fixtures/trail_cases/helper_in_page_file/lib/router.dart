import 'package:go_router/go_router.dart';
import 'pages/home_page.dart';
import 'pages/cart_page.dart';
import 'pages/result_page.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/cart', builder: (c, s) => const CartPage()),
  GoRoute(path: '/result', builder: (c, s) => const ResultPage()),
]);
